import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {CHECKS} from './motil-nightly-report.mjs';
import {checkAuditOnlyQuality,AUDIT_ONLY_POLICY} from './motil-nightly-audit-only-quality.mjs';

const REPO='juanvialcomber/v0-erpminia';
export const SIX_SLOT_POLICY='six-half-hour-v1';
export const AUDIT_MAX_AGE_MS=5*60*60000;
export const MANUAL_OWNER='juanvialcomber';
const SHA=/^[a-f0-9]{40}$/;
const ID=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PATH=/^(components\/production\/[a-z0-9-]+\.tsx|lib\/production\/[a-z0-9-]+\.mjs|tests\/[a-z0-9-]+\.test\.mjs)$/;
const branchFor=id=>'codex/motil-value-'+id;
const no=reason=>({status:'no_action',reason});
function chile(value){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value));
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
}
// Relate the scheduled audit to the prior Chile evening, even after midnight.
// GitHub schedule runs can start hours late; accept the same 00:17 UTC occurrence up to 04:00 Chile local
// (bounded [00:17 UTC, 07:00 UTC) window) so an intact delayed report is not discarded as wrong-night.
// The producer and the hourly consumer still require the same exact SHA/run and <5 h report freshness.
export function auditNight(value){
  const d=new Date(value);
  if(!Number.isFinite(d.getTime()))return null;
  const day=d.toISOString().slice(0,10);
  if(d.getTime()<Date.parse(day+'T00:17:00Z'))return null;
  const previous=new Date(day+'T12:00:00Z');previous.setUTCDate(previous.getUTCDate()-1);
  const night=previous.toISOString().slice(0,10), l=chile(d);
  return l.date===night || (l.date===day && l.minute<240) ? night : null;
}
export function validateManifest(m){
  if(m?.schemaVersion!==1||m.repository!==REPO||m.project!=='motil'||!(m.maxBlocksPerNight===3&&m.capacityPolicy===undefined||m.maxBlocksPerNight===6&&m.capacityPolicy===SIX_SLOT_POLICY)||m.protectedDraft?.number!==311||!SHA.test(m.protectedDraft.head)||!Array.isArray(m.tasks)||m.tasks.length>20)throw Error('invalid MOTIL value manifest');
  const ids=new Set(),priorities=new Set();
  for(const t of m.tasks){
    if(!ID.test(t.id)||ids.has(t.id)||!Number.isSafeInteger(t.priority)||t.priority<=0||priorities.has(t.priority)||
      !Array.isArray(t.paths)||t.paths.length<2||t.paths.length>4||new Set(t.paths).size!==t.paths.length||!t.paths.every(p=>PATH.test(p))||
      !t.paths.some(p=>p.startsWith('components/production/'))||!t.paths.some(p=>p.startsWith('tests/'))||
      ![t.area,t.evidence,t.benefit].every(s=>typeof s==='string'&&s.trim())||!Array.isArray(t.acceptance)||t.acceptance.length<3||!t.acceptance.every(s=>typeof s==='string'&&s.trim()))throw Error('invalid or duplicate value task');
    ids.add(t.id);priorities.add(t.priority);
  }
  if(m.daytimeCompleted!==undefined){
    const completed=m.daytimeCompleted;
    if(!Array.isArray(completed)||completed.length>m.tasks.length||new Set(completed.map(x=>x?.taskId)).size!==completed.length||
      completed.some(x=>!x||!ids.has(x.taskId)||!Number.isSafeInteger(x.pr)||x.pr<=0||
        x.branch!=='feature/'+x.taskId||!SHA.test(x.mergeSha??'')))throw Error('invalid daytime completion');
  }
  return [...m.tasks].sort((a,b)=>a.priority-b.priority);
}
// The ordinary manual diagnostic remains ineligible. This explicit night input
// must come from a workflow_dispatch by the repository owner, on attempt 1.
// The consumer also independently verifies owner approval of the exact receipt.
export function manualRecoveryRun(run){
  const night=auditNight(run?.createdAt);
  return run?.event==='workflow_dispatch'&&run.attempt===1&&run.actor===MANUAL_OWNER&&
    run.triggeringActor===MANUAL_OWNER&&typeof run.manualRecoveryNight==='string'&&
    !!night&&run.manualRecoveryNight===night;
}
export function greenNight(report,run,now){
  const natural=run?.event==='schedule';
  if(!natural&&!manualRecoveryRun(run))return false;
  if(report?.schemaVersion!==1||report.repository!==REPO||report.workflow!=='motil-nightly-quality.yml'||report.project!=='motil'||
    report.trigger!==run.event||report.runAttempt!==1||report.outcome!=='passed'||run.attempt!==1||
    !SHA.test(run.sha)||report.commit!==run.sha||report.runId!==run.id||!/^\d+$/.test(run.id)||
    report.counts?.passed!==CHECKS.length||report.counts.failed!==0||report.counts.incomplete!==0||report.firstFailure!==null||
    !Array.isArray(report.steps)||report.steps.length!==CHECKS.length||
    CHECKS.some(([id])=>report.steps.filter(s=>s.id===id&&s.outcome==='success').length!==1))return false;
  const time=Date.parse(report.generatedAt);
  if(!Number.isFinite(time)||time>now.getTime()||now.getTime()-time>=AUDIT_MAX_AGE_MS)return false;
  const created=Date.parse(run.createdAt), night=auditNight(created);
  return Number.isFinite(created)&&created<=time&&!!night&&night===auditNight(time)&&night===auditNight(now);
}
export async function chooseValue({manifest,report,run,now,read,rawManifest,auditOnly}){
  const tasks=validateManifest(manifest);
  const authenticated=auditOnly!==undefined?checkAuditOnlyQuality({...auditOnly,report,run,rawManifest,now,currentMain:run.sha}):null;
  if(auditOnly!==undefined?!authenticated:!greenNight(report,run,now))return no('invalid_or_incomplete_night');
  if(authenticated&&(!Number.isSafeInteger(authenticated.quality.maxBlocks)||authenticated.quality.maxBlocks>manifest.maxBlocksPerNight))return no('audit_only_capacity_invalid');
  if(await read.main()!==run.sha)return no('main_changed');
  const open=await read.open();
  if(!Array.isArray(open)||open.length>=100)return no('open_pr_inventory_incomplete');
  const blocking=open.filter(p=>!(p.number===311&&p.draft===true&&p.head?.sha===manifest.protectedDraft.head&&p.base?.ref==='main'));
  if(blocking.length||authenticated&&open.length!==0)return no('review_pending');
  const retired=new Set();
  // Daytime recovery is an independent delivery. Do not forge a nightly
  // marker or select it again. Require exact merged PR and ancestry on current main.
  for(const done of manifest.daytimeCompleted??[]){
    try{
      const pr=await read.pull(done.pr);
      if(pr?.number!==done.pr||pr.state!=='closed'||pr.merged!==true||!Number.isFinite(Date.parse(pr.merged_at))||
        pr.merge_commit_sha!==done.mergeSha||pr.base?.ref!=='main'||pr.base.repo?.full_name!==REPO||
        pr.head?.ref!==done.branch||pr.head.repo?.full_name!==REPO||
        await read.contains(done.mergeSha,run.sha)!==true)return no('daytime_completion_unverified');
      retired.add(done.taskId);
    }catch{return no('daytime_completion_unverified');}
  }
  const known=new Set(tasks.map(t=>t.id));
  for(const task of tasks){
    const history=await read.history(branchFor(task.id));
    if(!Array.isArray(history)||history.length>=100)return no('history_incomplete');
    if(history.some(p=>!Number.isFinite(Date.parse(p.created_at))))return no('history_incomplete');
    if(history.some(p=>auditNight(p.created_at)===auditNight(now)||String(p.body??'').split(/\r?\n/).includes('MOTIL_VALUE_NIGHT='+auditNight(now))))return no('already_proposed_tonight');
    if(history.length)retired.add(task.id);
    // Additional blocks are reserved in the same draft PR before their commits.
    for(const pr of history){
      for(const marker of String(pr.body??'').matchAll(/^MOTIL_VALUE_TASK=([a-z0-9-]+)$/gm)){
        if(!known.has(marker[1]))return no('history_unknown_task');
        retired.add(marker[1]);
      }
    }
  }
  const planned=[],paths=new Set();
  const eligible=authenticated?tasks.filter(t=>authenticated.quality.taskIds.includes(t.id)):tasks;
  if(authenticated&&JSON.stringify(eligible.map(t=>t.id))!==JSON.stringify(authenticated.quality.taskIds))return no('audit_only_queue_changed');
  for(const task of eligible){
    if(retired.has(task.id))continue;
    if(await read.branch(branchFor(task.id)))return no('orphan_branch');
    if(task.paths.some(p=>paths.has(p)))continue;
    planned.push(task);
    for(const p of task.paths)paths.add(p);
    if(planned.length===(authenticated?authenticated.quality.maxBlocks:manifest.maxBlocksPerNight))break;
  }
  if(authenticated&&JSON.stringify(planned.map(t=>t.id))!==JSON.stringify(authenticated.quality.taskIds))return no('audit_only_queue_ineligible');
  if(planned.length){
    const branch=branchFor(planned[0].id);
    if(await read.main()!==run.sha)return no('main_changed');
    const latest=await read.open();
    if(!Array.isArray(latest)||latest.length>=100||authenticated&&latest.length!==0||latest.some(p=>!(p.number===311&&p.draft===true&&p.head?.sha===manifest.protectedDraft.head&&p.base?.ref==='main')))return no('review_pending');
    for(const task of planned){
      const finalHistory=await read.history(branchFor(task.id));
      if(!Array.isArray(finalHistory)||finalHistory.length)return no('history_changed');
      if(await read.branch(branchFor(task.id)))return no('orphan_branch');
    }
    return {status:'candidate',branch,tasks:planned,night:auditNight(now),maxBlocks:authenticated?authenticated.quality.maxBlocks:manifest.maxBlocksPerNight,
      ...(authenticated?{auditOnly:{protocol:AUDIT_ONLY_POLICY,qualityDigest:authenticated.qualityDigest,queueDigest:authenticated.quality.queueDigest}}:{}),
      ...(manifest.capacityPolicy===SIX_SLOT_POLICY?{capacityPolicy:SIX_SLOT_POLICY}:{}),
      ...(manualRecoveryRun(run)?{manualRecovery:{night:run.manualRecoveryNight,actor:MANUAL_OWNER}}:{})};
  }
  return no('backlog_exhausted');
}
// Read-only producer after Monitor signs the new current-night queue.
export async function buildAuditOnlyPlan({rawManifest,report,run,now,read,auditOnly}){
 if(auditOnly===undefined)return no('audit_only_authorization_required');
 const result=await chooseValue({manifest:JSON.parse(rawManifest),rawManifest,report,run,now,read,auditOnly});
 if(result.status!=='candidate')return result;
 return {schemaVersion:1,repository:REPO,commit:run.sha,runId:run.id,runAttempt:run.attempt,generatedAt:now.toISOString(),manifestDigest:createHash('sha256').update(rawManifest).digest('hex'),...result};
}
export function githubReader(token){
  if(!token)throw Error('missing read token');
  const root='https://api.github.com/repos/'+REPO;
  async function get(path,missing=false){
    const result=await fetch(root+path,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(missing&&result.status===404)return null;
    if(!result.ok)throw Error('GitHub read failed '+result.status);
    return result.json();
  }
  return {
    main:async()=> (await get('/git/ref/heads/main')).object.sha,
    run:async id=>{
      if(!/^\d+$/.test(id))throw Error('invalid run id');
      // Public MOTIL workflow metadata is read without enlarging the job token.
      const response=await fetch(root+'/actions/runs/'+id,{headers:{Accept:'application/vnd.github+json'},redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw Error('GitHub run read failed '+response.status);
      return response.json();
    },
    pull:id=>get('/pulls/'+id),
    contains:async(base,head)=>{
      if(!SHA.test(base)||!SHA.test(head))return false;
      const c=await get('/compare/'+base+'...'+head);
      return c.base_commit?.sha===base&&c.merge_base_commit?.sha===base&&['ahead','identical'].includes(c.status)&&c.behind_by===0;
    },
    open:()=>get('/pulls?state=open&per_page=100'),
    history:branch=>get('/pulls?state=all&per_page=100&head='+encodeURIComponent('juanvialcomber:'+branch)),
    branch:async branch=>!!(await get('/branches/'+encodeURIComponent(branch),true)),
  };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const env=process.env;
  if(env.GITHUB_REPOSITORY!==REPO||env.GITHUB_REF!=='refs/heads/main')throw Error('wrong repository or ref');
  const raw=readFileSync(new URL('../docs/motil-nightly-value-backlog.json',import.meta.url),'utf8');
  const report=JSON.parse(readFileSync(env.REPORT_PATH,'utf8'));
  const run={sha:env.GITHUB_SHA,id:env.GITHUB_RUN_ID,attempt:Number(env.GITHUB_RUN_ATTEMPT),event:env.GITHUB_EVENT_NAME};
  const read=githubReader(env.GH_READ_TOKEN);
  if(!/^\d+$/.test(run.id))throw Error('invalid run identity');
  const actual=await read.run(run.id);
  if(String(actual?.id)!==run.id||actual.event!==run.event||actual.run_attempt!==run.attempt||
     actual.head_sha!==run.sha||actual.head_branch!=='main'||actual.repository?.full_name!==REPO||
     actual.path!=='.github/workflows/motil-nightly-quality.yml')throw Error('run identity mismatch');
  run.createdAt=actual.created_at;
  // The input is deliberately not recovered from a report or assumed from a
  // green manual run. The GitHub context supplies the requested night; REST
  // confirms both real actors. Retried runs never become a new authorization.
  if(run.event==='workflow_dispatch'){
    run.actor=actual.actor?.login;
    run.triggeringActor=actual.triggering_actor?.login;
    run.manualRecoveryNight=env.MOTIL_MANUAL_RECOVERY_NIGHT;
    if(env.GITHUB_ACTOR!==run.actor||env.GITHUB_TRIGGERING_ACTOR!==run.triggeringActor)
      throw Error('manual actor identity mismatch');
  }
  const now=new Date();
  const result=await chooseValue({manifest:JSON.parse(raw),report,run,now,read});
  const plan={schemaVersion:1,repository:REPO,commit:run.sha,runId:run.id,runAttempt:run.attempt,generatedAt:now.toISOString(),manifestDigest:createHash('sha256').update(raw).digest('hex'),...result};
  writeFileSync(env.PLAN_PATH,JSON.stringify(plan,null,2)+'\n');
  // Safe explicit marker for consumers without archive access; no secrets or data records.
  console.log('MOTIL_VALUE_PLAN '+JSON.stringify(plan));
  appendFileSync(env.GITHUB_STEP_SUMMARY,'\n## Próxima funcionalidad MOTIL\n\n'+(result.status==='candidate'?result.tasks.map(t=>t.area+' · '+t.id).join(' / '):'Sin propuesta: '+result.reason)+'\n');
}
