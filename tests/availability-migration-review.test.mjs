import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REPO, PROJECT, ENVIRONMENT, BLOB, candidate, authorize, validateReviewUrl, catalogSql, assessCatalog } from '../scripts/availability-migration-review.mjs';

const sha='a'.repeat(40);
const review = () => ({
  event:'workflow_dispatch',repo:REPO,ref:'refs/heads/main',sha,currentMain:sha,runAttempt:'1',stage:'preflight',
  authorizedSha:sha,actor:'operator',triggeringActor:'operator',
  environment:{id:1,name:ENVIRONMENT,can_admins_bypass:false,protection_rules:[{type:'required_reviewers',prevent_self_review:true,reviewers:[{type:'User',reviewer:{login:'admin'}}]}],
    deployment_branch_policy:{custom_branch_policies:true,protected_branches:false}},
  policies:{total_count:1,branch_policies:[{type:'branch',name:'main'}]},
  approvals:[{state:'approved',user:{login:'admin'},environments:[{id:1,name:ENVIRONMENT}],comment:'MOTIL '+PROJECT+' preflight '+sha+' '+BLOB}]
});
test('pinned candidate and workflow explicitly exclude production writes',()=>{
  assert.ok(candidate().length > 1000);
  const workflow=readFileSync(new URL('../.github/workflows/availability-migration-review.yml',import.meta.url),'utf8');
  assert.match(workflow,/environment: motil-production-migrations/);
  assert.match(workflow,/github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(workflow,/db push|SUPABASE_SERVICE_ROLE_KEY|VERCEL_TOKEN|apply_migration/);
  assert.ok(workflow.indexOf('mjs authorize') < workflow.indexOf('secrets.MOTIL_MIGRATION_READONLY_DATABASE_URL'));
});
test('exact independent approval, scope and main required; deny self-review or replay',()=>{
  assert.equal(authorize(review()).reviewer,'admin');
  for(const patch of [{event:'pull_request'},{repo:'other/repo'},{ref:'refs/heads/other'},{currentMain:'b'.repeat(40)},
    {authorizedSha:''},{runAttempt:'2'},{actor:'admin'},{triggeringActor:'admin'},{approvals:[]},
    {approvals:[{...review().approvals[0],comment:'Approved'}]},{approvals:[{...review().approvals[0],user:{login:'someone'}}]},
    {policies:{total_count:1,branch_policies:[{name:'*',type:'branch'}]}}]) assert.throws(()=>authorize({...review(),...patch}));
  const missing=review();missing.environment.protection_rules=[];assert.throws(()=>authorize(missing));
  const bypass=review();bypass.environment.protection_rules[0].prevent_self_review=false;assert.throws(()=>authorize(bypass));
  const adminBypass=review();adminBypass.environment.can_admins_bypass=true;assert.throws(()=>authorize(adminBypass));
});
test('connection must be canonical, with dedicated role and verified TLS',()=>{
  const host='db.'+PROJECT+'.supabase.co';
  assert.equal(validateReviewUrl('postgresql://audit:example@'+host+':5432/postgres?sslmode=verify-full').hostname,host);
  for(const url of ['', 'postgresql://audit:example@elsewhere.test/postgres?sslmode=verify-full',
    'postgresql://postgres:example@'+host+'/postgres?sslmode=verify-full',
    'postgresql://service_role:example@'+host+'/postgres?sslmode=verify-full',
    'postgresql://audit:example@'+host+'/postgres?sslmode=require',
    'postgresql://audit:example@'+host+'/postgres?sslmode=verify-full&options=unsafe']) assert.throws(()=>validateReviewUrl(url));
});
test('catalog check is read-only and refuses partial migration',()=>{
  const before={readOnly:true,limitedRole:true,prerequisites:true,sourceRls:true,servicePrerequisites:true,auditExists:false,functionExists:false};
  assert.equal(assessCatalog(before,'preflight','body').result,'PASS_METADATA_ONLY');
  assert.throws(()=>assessCatalog({...before,servicePrerequisites:false},'preflight','body'));
  assert.throws(()=>assessCatalog({...before,auditExists:true},'preflight','body'));
  assert.throws(()=>assessCatalog({...before,limitedRole:false},'preflight','body'));
  const after={...before,auditExists:true,functionExists:true,auditAcl:true,functionAcl:true,versionRecorded:true,functionBody:'body'};
  assert.equal(assessCatalog(after,'postcheck','body').versionRecorded,true);
  for(const patch of [{versionRecorded:false},{functionBody:'different'},{functionAcl:false},{auditAcl:false},{readOnly:false}]) assert.throws(()=>assessCatalog({...after,...patch},'postcheck','body'));
  assert.match(catalogSql('preflight',''),/^begin read only;/);
  assert.match(catalogSql('postcheck','20261202000000'),/schema_migrations where version='20261202000000'/);
  assert.throws(()=>catalogSql('postcheck',"20261202';drop"));
});
