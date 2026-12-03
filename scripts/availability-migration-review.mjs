import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

export const REPO = 'juanvialcomber/v0-erpminia';
export const PROJECT = 'ttlptyheuqeotadtcbaw';
export const ENVIRONMENT = 'motil-production-migrations';
export const CANDIDATE = 'supabase/review/availability-identity-reconciliation-v1.sql';
export const BLOB = '95243151569cfa11c7c7e1e570df541dc4af8d26';
const root = new URL('../', import.meta.url);
const shaPattern = /^[a-f0-9]{40}$/;
const versionPattern = /^\d{14}$/;
const check = (condition, message) => { if (!condition) throw new Error(message); };
export function blobHash(bytes) {
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}
export function candidate() {
  const bytes = readFileSync(new URL(CANDIDATE, root));
  check(blobHash(bytes) === BLOB, 'Candidate changed: new review required');
  return bytes;
}

export function authorize({ event, repo, ref, sha, currentMain, runAttempt, stage, authorizedSha, actor, triggeringActor, environment, policies, approvals }) {
  check(event === 'workflow_dispatch' && repo === REPO && ref === 'refs/heads/main', 'Only manual runs from canonical main');
  check(shaPattern.test(sha) && sha === currentMain && sha === authorizedSha, 'Missing or stale administrator authorization for exact SHA');
  check(runAttempt === '1' && ['preflight','postcheck'].includes(stage), 'New dispatch required for each live stage');
  check(environment?.name === ENVIRONMENT && environment.can_admins_bypass === false,
    'Protected environment and disabled administrative bypass required');
  const rule = environment.protection_rules?.find(x => x.type === 'required_reviewers');
  const reviewers = rule?.reviewers?.filter(x => x.type === 'User').map(x => x.reviewer?.login?.toLowerCase()).filter(Boolean) ?? [];
  check(rule?.prevent_self_review === true && reviewers.length > 0, 'Independent named reviewers required');
  check(environment.deployment_branch_policy?.custom_branch_policies === true &&
    environment.deployment_branch_policy?.protected_branches === false, 'Exact main branch restriction required');
  check(policies?.total_count === 1 && policies.branch_policies?.length === 1 &&
    policies.branch_policies[0].name === 'main' && policies.branch_policies[0].type === 'branch', 'Environment must allow only main branch');
  const comment = 'MOTIL ' + PROJECT + ' ' + stage + ' ' + sha + ' ' + BLOB;
  const relevant = Array.isArray(approvals) ? approvals.filter(x => x.environments?.some(e => e.name === ENVIRONMENT && e.id === environment.id)) : [];
  check(relevant.length === 1, 'Require one unambiguous review receipt for this run');
  const approved = relevant[0];
  const login = approved?.user?.login?.toLowerCase();
  check(approved?.state === 'approved' && approved.comment?.trim() === comment &&
    login && reviewers.includes(login) && login !== actor?.toLowerCase() && login !== triggeringActor?.toLowerCase(),
    'Independent approval with exact stage, project, SHA and candidate checksum required');
  return { reviewer:login,stage,sha,project:PROJECT,candidateBlob:BLOB };
}

export function validateReviewUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('No approved read-only database connection'); }
  const user = decodeURIComponent(url.username).toLowerCase();
  check(['postgres:', 'postgresql:'].includes(url.protocol) &&
    url.hostname === 'db.' + PROJECT + '.supabase.co' && (url.port === '' || url.port === '5432') &&
    url.pathname === '/postgres' && user && !['postgres','service_role','supabase_admin'].includes(user) &&
    url.searchParams.get('sslmode') === 'verify-full' &&
    [...url.searchParams.keys()].every(k => k === 'sslmode' || k === 'sslrootcert') &&
    (!url.searchParams.has('sslrootcert') || url.searchParams.get('sslrootcert') === 'system') &&
    !url.hash, 'Require canonical direct host, restricted audit role and verified TLS');
  return url;
}

export function versionedFile(version) {
  check(versionPattern.test(version), 'Postcheck requires an exact migration version');
  const files = readdirSync(new URL('supabase/migrations/', root)).filter(f => f.startsWith(version + '_') && f.endsWith('.sql'));
  check(files.length === 1, 'No unique versioned migration in reviewed main');
  check(blobHash(readFileSync(new URL('supabase/migrations/' + files[0], root))) === BLOB,
    'Versioned migration differs from reviewed candidate');
  return files[0];
}

export function catalogSql(stage, version) {
  check(['preflight','postcheck'].includes(stage), 'Unknown live stage');
  if (stage === 'postcheck') check(versionPattern.test(version), 'Invalid migration version');
  const history = stage === 'postcheck' ? "(select exists(select 1 from supabase_migrations.schema_migrations where version='" + version + "'))" : 'null';
  return "begin read only;\n" +
    "with ids as (select to_regclass('public.maintenance_reported_availability_sources') s,to_regclass('public.maintenance_reported_availability_rows') r,to_regclass('public.maintenance_availability_identity_decisions') a,to_regclass('canonical.assets') c,to_regclass('public.canonical_assets_current') v,to_regprocedure('public.reconcile_reported_availability_identity_v1(uuid,uuid,uuid,uuid,uuid,text,timestamptz,uuid,text,jsonb)') f),\n" +
    "checks as (select *, (select not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb and not rolreplication from pg_roles where rolname=current_user) and not pg_has_role(current_user,'service_role','MEMBER') and not pg_has_role(current_user,'postgres','MEMBER') audit_role_limited,\n" +
    "coalesce((select bool_and(relrowsecurity) from pg_class where oid in (s,r) having count(*)=2),false) source_rls,\n" +
    "case when s is not null and r is not null and c is not null and v is not null then has_schema_privilege('service_role','canonical','USAGE') and has_table_privilege('service_role',s,'SELECT') and has_table_privilege('service_role',s,'UPDATE') and has_table_privilege('service_role',r,'SELECT') and has_table_privilege('service_role',r,'UPDATE') and has_table_privilege('service_role',c,'SELECT') and has_table_privilege('service_role',c,'UPDATE') and has_table_privilege('service_role',v,'SELECT') else false end service_prerequisites,\n" +
    "case when a is not null then (select relrowsecurity from pg_class where oid=a) and has_table_privilege('service_role',a,'SELECT') and has_table_privilege('service_role',a,'INSERT') and not has_table_privilege('service_role',a,'UPDATE') and not has_table_privilege('service_role',a,'DELETE') and not has_table_privilege('service_role',a,'TRUNCATE') and not has_table_privilege('anon',a,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') and not has_table_privilege('authenticated',a,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') else false end audit_acl,\n" +
    "case when f is not null then (select not prosecdef and proconfig @> array['search_path=\"\"'] from pg_proc where oid=f) and has_function_privilege('service_role',f,'EXECUTE') and not has_function_privilege('anon',f,'EXECUTE') and not has_function_privilege('authenticated',f,'EXECUTE') else false end function_acl from ids)\n" +
    "select json_build_object('readOnly',current_setting('transaction_read_only')='on','limitedRole',audit_role_limited,'prerequisites',s is not null and r is not null and c is not null and v is not null,'sourceRls',source_rls,'servicePrerequisites',service_prerequisites,'auditExists',a is not null,'functionExists',f is not null,'auditAcl',audit_acl,'functionAcl',function_acl,'functionBody',(select prosrc from pg_proc where oid=f),'versionRecorded'," + history + ") from checks;\nrollback;";
}

export function assessCatalog(data, stage, expectedBody) {
  check(data.readOnly === true && data.limitedRole === true && data.prerequisites === true &&
    data.sourceRls === true && data.servicePrerequisites === true, 'Live prerequisites or least privilege not certified');
  if (stage === 'preflight') {
    check(data.auditExists === false && data.functionExists === false, 'Unexpected existing migration objects: reconcile first');
  } else if (stage === 'postcheck') {
    check(data.auditExists === true && data.functionExists === true && data.auditAcl === true &&
      data.functionAcl === true && data.versionRecorded === true && data.functionBody === expectedBody, 'Postcheck failed: version, body or grants differ');
  } else throw new Error('Unknown stage');
  return {stage,result:'PASS_METADATA_ONLY',sourceRls:true,servicePrerequisites:true,auditExists:data.auditExists,functionExists:data.functionExists,versionRecorded:data.versionRecorded};
}
const summary = message => {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n');
};
async function api(path) {
  const r = await fetch('https://api.github.com/repos/' + REPO + path, {
    headers:{authorization:'Bearer ' + process.env.GH_TOKEN,accept:'application/vnd.github+json'},
    signal:AbortSignal.timeout(10000),redirect:'error'
  });
  check(r.ok, 'GitHub approval evidence unavailable');
  return r.json();
}
async function verifyApproval(stage,version) {
  check(process.env.GH_TOKEN && /^\d+$/.test(process.env.GITHUB_RUN_ID ?? ''), 'GitHub run identity unavailable');
  const [mainRef,environment,policies,approvals] = await Promise.all([
    api('/git/ref/heads/main'),api('/environments/' + ENVIRONMENT),
    api('/environments/' + ENVIRONMENT + '/deployment-branch-policies'),
    api('/actions/runs/' + process.env.GITHUB_RUN_ID + '/approvals')
  ]);
  const receipt = authorize({event:process.env.GITHUB_EVENT_NAME,repo:process.env.GITHUB_REPOSITORY,ref:process.env.GITHUB_REF,
    sha:process.env.GITHUB_SHA,currentMain:mainRef.object?.sha,runAttempt:process.env.GITHUB_RUN_ATTEMPT,
    stage,authorizedSha:process.env.MOTIL_MIGRATION_AUTHORIZED_SHA,actor:process.env.GITHUB_ACTOR,
    triggeringActor:process.env.GITHUB_TRIGGERING_ACTOR,environment,policies,approvals});
  if (stage === 'postcheck') versionedFile(version);
  return receipt;
}
async function main() {
  const command = process.argv[2];
  const bytes = candidate();
  if (command === 'plan') {
    summary('REVIEW ONLY: ' + PROJECT + ' | candidate ' + BLOB + ' | no database access or migration application');
    return;
  }
  check(['authorize','inspect'].includes(command), 'Unknown command');
  const stage = process.env.MIGRATION_STAGE, version = process.env.MIGRATION_VERSION ?? '';
  const approval = await verifyApproval(stage,version);
  summary('Administrative receipt: ' + JSON.stringify(approval));
  if (command === 'authorize') return;
  const url = validateReviewUrl(process.env.MOTIL_MIGRATION_READONLY_DATABASE_URL);
  // The audit connection must be independently granted by the database administrator.
  // No application credentials, alternate account or provider fallback.
  const env = {PATH:process.env.PATH,HOME:process.env.HOME,PGDATABASE:url.toString(),
    PGCONNECT_TIMEOUT:'8',PGOPTIONS:'-c default_transaction_read_only=on -c statement_timeout=15000'};
  const result = spawnSync('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1'],{
    env,input:catalogSql(stage,version),encoding:'utf8',timeout:25000,maxBuffer:256*1024
  });
  check(result.status === 0 && !result.error, 'Read-only check failed; no retry or fallback');
  let data;
  try { data=JSON.parse(result.stdout.trim()); } catch { throw new Error('Invalid catalog response'); }
  const body = bytes.toString('utf8').match(/as \$\$([\s\S]*?)\$\$;/i)?.[1];
  check(typeof body === 'string', 'Candidate body unavailable');
  summary(JSON.stringify(assessCatalog(data,stage,body)));
  summary('Not an activation certificate: writer inventory, actual role matrix, database advisors and authenticated QA remain separate gates.');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => { console.error('HOLD: ' + (error instanceof SyntaxError || error instanceof TypeError || error instanceof URIError ? 'Invalid verification response' : error.message)); process.exitCode=1; });
}
