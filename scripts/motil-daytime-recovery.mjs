// Separate, opt-in recovery lane. No network, dispatch or GitHub writes.
// The controller must verify external sources and implement a durable CAS.
import {createHash,createPublicKey,verify} from 'node:crypto';
import {CHECKS} from './motil-nightly-report.mjs';
import {validateManifest,AUDIT_MAX_AGE_MS} from './motil-nightly-value-plan.mjs';

export const DAYTIME_POLICY='motil-daytime-recovery-v1';
const REPO='juanvialcomber/v0-erpminia',REPO_ID=1424367802;
const WORKFLOW='.github/workflows/motil-audit-only.yml',WORKFLOW_ID='472915404';
const SHA=/^[a-f0-9]{40}$/, DIGEST=/^sha256:[a-f0-9]{64}$/, ID=/^[1-9][0-9]{0,19}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const stop=reason=>({status:'no_action',reason});
const hash=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const marker=(body,key)=>String(body??'').split(/\r?\n/).filter(l=>l.startsWith(key+'=')).map(l=>l.slice(key.length+1));
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function local(t){
  if(!Number.isFinite(t))return null;
  const p=Object.fromEntries(fmt.formatToParts(t).map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
}
export function daytimeWindow(now){
  const t=now instanceof Date?now.getTime():NaN,l=local(t);
  if(!l||l.minute<510||l.minute>=1080)return null;
  const night=new Date(Date.parse(l.date+'T12:00:00Z')-86400000).toISOString().slice(0,10);
  return {day:l.date,night};
}
// Fixed-order canonical encoding, including the separate daytime policy.
export function daytimePermitPayload(p){
  return JSON.stringify([p.protocol,p.repository,p.repositoryId,p.workflow,p.workflowId,p.night,p.day,p.baseSha,
    p.manifestDigest,p.taskId,p.runId,p.actorId,p.nonce,p.reportDigest,p.intentReceiptDigest,p.failureDigest,
    p.authorityDigest,p.leaseId,p.executorId,p.fence,p.leaseRevision,p.claimRevision,p.leaseExpiresAt,p.reportGeneratedAt,p.issuedAt,p.expiresAt]);
}
const sameDay=(t,day)=>daytimeWindow(new Date(t))?.day===day;
function verifiedPermit({rawManifest,currentMain,now,daytimeAuthorization:a}){
  const p=a?.permit,authority=a?.authority,t=now instanceof Date?now.getTime():NaN,window=daytimeWindow(now);
  if(!window||!p||p.protocol!==DAYTIME_POLICY||p.repository!==REPO||p.repositoryId!==REPO_ID||
    p.workflow!==WORKFLOW||p.workflowId!==WORKFLOW_ID||p.night!==window.night||p.day!==window.day||
    !SHA.test(currentMain)||p.baseSha!==currentMain||typeof rawManifest!=='string'||p.manifestDigest!==hash(rawManifest)||
    !['manifestDigest','reportDigest','intentReceiptDigest','failureDigest','authorityDigest'].every(k=>DIGEST.test(p[k]??''))||
    !ID.test(p.runId??'')||!ID.test(p.actorId??'')||!UUID.test(p.nonce??'')||!UUID.test(p.leaseId??'')||
    typeof p.executorId!=='string'||!/^[a-zA-Z0-9._-]{1,100}$/.test(p.executorId)||
    !Number.isSafeInteger(p.fence)||p.fence<1||!Number.isSafeInteger(p.leaseRevision)||p.leaseRevision<0||p.leaseRevision>=Number.MAX_SAFE_INTEGER||
    !Number.isSafeInteger(p.claimRevision)||p.claimRevision<0||p.claimRevision>=Number.MAX_SAFE_INTEGER||
    ![p.reportGeneratedAt,p.issuedAt,p.expiresAt,p.leaseExpiresAt,authority?.expiresAt].every(Number.isSafeInteger)||
    ![p.reportGeneratedAt,p.issuedAt,p.expiresAt-1,p.leaseExpiresAt-1].every(x=>sameDay(x,p.day))||
    p.reportGeneratedAt>p.issuedAt||p.issuedAt>t||t>=p.expiresAt||
    p.expiresAt>Math.min(p.reportGeneratedAt+AUDIT_MAX_AGE_MS,p.issuedAt+3600000,p.leaseExpiresAt,authority.expiresAt))return null;
  // The independently verified owner decision must cover this exact receipt,
  // task and failure. The public key is never sourced from the artifact/PR.
  if(authority.sourceVerified!==true||authority.ownerApproved!==true||authority.singleControllerVerified!==true||
    authority.sharedLeaseVerified!==true||authority.nightlyQuiescedVerified!==true||authority.appIdentityVerified!==true||
    authority.protocol!==DAYTIME_POLICY||authority.repository!==REPO||authority.night!==p.night||authority.day!==p.day||
    authority.baseSha!==p.baseSha||authority.manifestDigest!==p.manifestDigest||authority.runId!==p.runId||
    authority.taskId!==p.taskId||authority.failureDigest!==p.failureDigest||authority.authorityDigest!==p.authorityDigest||
    String(authority.appActorId)!==p.actorId||authority.publicKeyDigest!==hash(String(a.publicKey))||
    !/^ed25519:[A-Za-z0-9_-]{59}$/.test(a.publicKey??'')||!/^ed25519:[a-f0-9]{128}$/.test(a.signature??''))return null;
  if((authority.authorizationKind===STANDING_DAYTIME_POLICY.id||p.authorityDigest===STANDING_DAYTIME_DIGEST)&&!standingPolicy(a,p))return null;
  const raw=Buffer.from(a.publicKey.slice(8),'base64url');
  if(raw.length!==44||raw.toString('base64url')!==a.publicKey.slice(8))return null;
  const key=createPublicKey({key:raw,format:'der',type:'spki'}),payload=daytimePermitPayload(p);
  if(key.asymmetricKeyType!=='ed25519'||!verify(null,Buffer.from(payload),key,Buffer.from(a.signature.slice(8),'hex')))return null;
  return {p,permitDigest:hash(JSON.stringify([payload,a.signature]))};
}
function jsonBytes(bytes,digest){
  if(!Buffer.isBuffer(bytes)||bytes.length===0||bytes.length>65536||hash(bytes)!==digest)return null;
  return JSON.parse(bytes.toString('utf8'));
}
function auditValid(source,p,failure){
  const {audit:r,auditRuns:runs,auditInventoryComplete,daytimeAuthorization:a,now}=source;
  if(a.auditArtifactsVerified!==true||auditInventoryComplete!==true||!Array.isArray(runs)||runs.length===0||runs.length>=100||
    !r||r.id!==p.runId||r.sha!==p.baseSha||r.repository!==REPO||r.repositoryId!==REPO_ID||r.headBranch!=='main'||
    r.event!=='workflow_dispatch'||r.attempt!==1||r.workflow!==WORKFLOW||String(r.workflowId)!==WORKFLOW_ID||
    String(r.actorId)!==p.actorId||String(r.triggeringActorId)!==p.actorId||r.nonce!==p.nonce||
    typeof r.actor!=='string'||!r.actor.trim()||r.triggeringActor!==r.actor||
    r.status!=='completed'||r.conclusion!=='success'||r.reportUploaded!==true||r.allTenChecksPassed!==true||
    !sameDay(Date.parse(r.createdAt),p.day)||Date.parse(r.createdAt)<=failure.observedAt||Date.parse(r.createdAt)>p.reportGeneratedAt)return false;
  const seen=new Set();
  for(const run of runs){
    if(!run||!ID.test(run.id??'')||seen.has(run.id)||!SHA.test(run.sha??'')||run.repository!==REPO||
      run.headBranch!=='main'||!['schedule','workflow_dispatch'].includes(run.event)||
      ![WORKFLOW,'.github/workflows/motil-nightly-quality.yml'].includes(run.workflow)||!Number.isSafeInteger(run.attempt)||run.attempt<1||
      ![p.day,p.night].includes(local(Date.parse(run.createdAt))?.date)||Date.parse(run.createdAt)>now.getTime()||
      run.status!=='completed'||![true,false].includes(run.candidate))return false;
    if(run.candidate&&(run.conclusion!=='success'||run.attempt!==1))return false;
    seen.add(run.id);
  }
  const selected=runs.find(x=>x.id===p.runId);
  if(!selected||selected.candidate!==true||selected.sha!==r.sha||selected.event!==r.event||selected.attempt!==r.attempt||
    selected.workflow!==r.workflow||selected.createdAt!==r.createdAt||
    runs.some(x=>x.id!==p.runId&&x.candidate&&Date.parse(x.createdAt)>failure.observedAt))return false;
  const summary=x=>[x.id,x.sha,x.event,x.attempt,x.createdAt,x.status,x.conclusion,x.candidate,x.repository,x.headBranch,x.workflow];
  // Re-read the complete inventory, including late or alternate-SHA runs.
  const earlier=runs.filter(x=>Date.parse(x.createdAt)<=failure.observedAt).map(summary).sort();
  if(!equal(earlier,failure.runs.map(summary).sort()))return false;
  const report=jsonBytes(a.reportBytes,p.reportDigest),receipt=jsonBytes(a.intentReceiptBytes,p.intentReceiptDigest);
  if(!report||report.schemaVersion!==1||report.project!=='motil'||report.repository!==REPO||report.workflow!=='motil-nightly-quality.yml'||
    report.commit!==p.baseSha||report.runId!==p.runId||report.runAttempt!==1||report.trigger!==r.event||
    Date.parse(report.generatedAt)!==p.reportGeneratedAt||report.outcome!=='passed'||report.firstFailure!==null||
    report.counts?.passed!==CHECKS.length||report.counts?.failed!==0||report.counts?.incomplete!==0||
    !Array.isArray(report.steps)||report.steps.length!==CHECKS.length||
    CHECKS.some(([id])=>report.steps.filter(s=>s?.id===id&&s?.outcome==='success').length!==1))return false;
  return receipt?.schemaVersion===1&&receipt.kind==='n3-audit-only-v1'&&receipt.repository===REPO&&receipt.sha===p.baseSha&&
    receipt.runId===p.runId&&receipt.runAttempt===1&&receipt.event===r.event&&String(receipt.actorId)===p.actorId&&
    receipt.actor===r.actor&&receipt.triggeringActor===r.triggeringActor&&receipt.actor===receipt.triggeringActor&&
    receipt.workflowRef===REPO+'/'+WORKFLOW+'@refs/heads/main'&&receipt.night===p.night&&receipt.nonce===p.nonce&&
    receipt.reportArtifact==='motil-nightly-report'&&receipt.reportSha256===p.reportDigest&&receipt.reportOutcome==='passed'&&
    sameDay(Date.parse(receipt.generatedAt),p.day)&&Date.parse(receipt.generatedAt)>=p.reportGeneratedAt&&Date.parse(receipt.generatedAt)<=p.issuedAt;
}
const REASONS=new Set(['audit_missing','audit_failed','audit_late','receipt_expired','main_changed','prior_ci_failed','slot_missed']);
function failureValid(source,p,tasks){
  const a=source.daytimeAuthorization,f=jsonBytes(a.failureBytes,p.failureDigest);
  if(!f||a.failureSourceVerified!==true||f.protocol!==DAYTIME_POLICY||f.repository!==REPO||f.night!==p.night||
    f.status!=='terminal'||!REASONS.has(f.reason)||f.inventoryComplete!==true||f.noActiveExecutor!==true||
    !Number.isSafeInteger(f.observedAt)||local(f.observedAt)?.date!==p.day||local(f.observedAt)?.minute<240||f.observedAt>p.issuedAt||
    !Array.isArray(f.pendingTaskIds)||!f.pendingTaskIds.length||new Set(f.pendingTaskIds).size!==f.pendingTaskIds.length||
    !equal(tasks.filter(t=>f.pendingTaskIds.includes(t.id)).map(t=>t.id),f.pendingTaskIds)||
    !Array.isArray(f.runs)||f.runs.length>=100)return null;
  const ids=new Set();
  for(const r of f.runs){
    const when=local(Date.parse(r?.createdAt));
    if(!r||!ID.test(r.id??'')||ids.has(r.id)||!SHA.test(r.sha??'')||!['schedule','workflow_dispatch'].includes(r.event)||
      !Number.isSafeInteger(r.attempt)||r.attempt<1||r.status!=='completed'||![true,false].includes(r.candidate)||
      r.repository!==REPO||r.headBranch!=='main'||![WORKFLOW,'.github/workflows/motil-nightly-quality.yml'].includes(r.workflow)||
      !when||!(when.date===p.night||when.date===p.day)||Date.parse(r.createdAt)>f.observedAt||
      (r.candidate&&(r.conclusion!=='success'||r.attempt!==1)))return null;
    ids.add(r.id);
  }
  if(f.reason==='audit_missing'&&(f.runId!==null||f.runs.some(r=>r.candidate)))return null;
  if(f.reason==='audit_failed'&&(f.runs.some(r=>r.candidate)||!f.runs.some(r=>r.id===f.runId&&r.attempt===1&&r.conclusion==='failure')))return null;
  if(f.reason!=='audit_missing'&&(!ID.test(f.runId??'')||!ids.has(f.runId)))return null;
  return f;
}
function nextTask(source,p,manifest,tasks,failure){
  const {open,history,branches,currentPR,commits=[],daytimeAuthorization:a}=source;
  if(currentPR!=null||!Array.isArray(open)||open.length!==0||!Array.isArray(commits)||commits.length)return stop('review_pending');
  // A completed independent daytime delivery must be verified on exact main.
  const completed=manifest.daytimeCompleted??[];
  if(a.completionInventoryVerified!==true||a.completionInventorySha!==p.baseSha)return stop('daytime_completion_unverified');
  const retired=new Set(completed.map(x=>x.taskId)),known=new Set(tasks.map(t=>t.id));
  for(const t of tasks){
    const list=history?.[t.id];
    if(!Array.isArray(list)||list.length>=100||typeof branches?.[t.id]!=='boolean')return stop('history_invalid');
    if(branches[t.id]&&!list.length)return stop('orphan_branch');
    if(list.length)retired.add(t.id);
    for(const pr of list){
      if(!pr||pr.state!=='closed'||!Number.isSafeInteger(pr.number)||pr.number<=0||!Number.isFinite(Date.parse(pr.created_at))||
        pr.base?.ref!=='main'||pr.base?.repo?.full_name!==REPO||pr.head?.repo?.full_name!==REPO||
        !['codex/motil-value-'+t.id,'feature/'+t.id].includes(pr.head.ref))return stop('history_invalid');
      if(marker(pr.body,'MOTIL_VALUE_DAYTIME').length&&marker(pr.body,'MOTIL_VALUE_NIGHT').includes(p.night))return stop('daytime_already_claimed');
      for(const id of marker(pr.body,'MOTIL_VALUE_TASK')){
        if(!known.has(id))return stop('history_invalid');
        retired.add(id);
      }
    }
  }
  const next=tasks.find(t=>failure.pendingTaskIds.includes(t.id)&&!retired.has(t.id));
  if(!next)return stop('daytime_backlog_exhausted');
  if(next.id!==p.taskId)return stop('daytime_task_not_first_pending');
  return next;
}
function leaseValid(source,p,permitDigest,claimed){
  const a=source.daytimeAuthorization,l=a.lease,n=a.nightClaim;
  if(a.executionIdentityVerified!==true||a.executorId!==p.executorId||a.leaseSnapshotVerified!==true||a.claimLedgerVerified!==true||
    !n||n.scope!==REPO||n.night!==p.night||
    !l||l.scope!==REPO||l.id!==p.leaseId||l.holder!==p.executorId||l.fence!==p.fence||
    l.expiresAt!==p.leaseExpiresAt||source.now.getTime()>=l.expiresAt)return false;
  return claimed?l.state==='claimed'&&l.revision===p.leaseRevision+1&&l.claimId===permitDigest&&l.taskId===p.taskId&&
    n.state==='claimed'&&n.revision===p.claimRevision+1&&n.claimId===permitDigest&&n.taskId===p.taskId&&n.holder===p.executorId&&n.fence===p.fence:
    l.state==='held'&&l.revision===p.leaseRevision&&l.claimId===null&&l.taskId===null&&
    n.state==='unclaimed'&&n.revision===p.claimRevision&&n.claimId===null&&n.taskId===null&&n.holder===null&&n.fence===null;
}
function evaluate(source,claimed){
  try{
    const {rawManifest}=source;
    if(['recoveryAuthorization','manualAuthorization','capacityAuthorization','continuousAuthorization','auditOnlyAuthorization'].some(k=>source[k]!==undefined))return stop('daytime_mixed_authorization');
    const manifest=JSON.parse(rawManifest),tasks=validateManifest(manifest);
    const verified=verifiedPermit(source);
    if(!verified)return stop('daytime_authorization_invalid');
    const {p,permitDigest}=verified;
    const failure=failureValid(source,p,tasks);
    if(!failure)return stop('daytime_failure_unverified');
    if(!auditValid(source,p,failure))return stop('daytime_receipt_invalid');
    const task=nextTask(source,p,manifest,tasks,failure);
    if(task.status==='no_action')return task;
    if(!leaseValid(source,p,permitDigest,claimed))return stop('daytime_lease_invalid');
    const plan={schemaVersion:1,status:'candidate',repository:REPO,commit:p.baseSha,runId:p.runId,runAttempt:1,
      generatedAt:new Date(p.issuedAt).toISOString(),manifestDigest:p.manifestDigest.slice(7),night:p.night,maxBlocks:1,
      ...(manifest.capacityPolicy?{capacityPolicy:manifest.capacityPolicy}:{}),
      branch:'codex/motil-value-'+task.id,tasks:[task],daytime:{protocol:DAYTIME_POLICY,day:p.day,permitDigest}};
    if(source.plan!==undefined&&!equal(source.plan,plan))return stop('daytime_plan_changed');
    return {status:'candidate',plan,permitDigest,task,lease:{id:p.leaseId,fence:p.fence,revision:claimed?p.leaseRevision+1:p.leaseRevision,
      holder:p.executorId,night:p.night,claimRevision:claimed?p.claimRevision+1:p.claimRevision},deadlineAt:new Date(p.expiresAt).toISOString(),slot:p.night+'-day-'+p.day,
      markers:['MOTIL_VALUE_RUN='+p.runId,'MOTIL_VALUE_NIGHT='+p.night,'MOTIL_VALUE_BASE='+p.baseSha,
        'MOTIL_VALUE_DAYTIME='+DAYTIME_POLICY,'MOTIL_VALUE_DAYTIME_PERMIT='+permitDigest,
        'MOTIL_VALUE_TASK='+task.id,'MOTIL_VALUE_SLOT='+p.night+'-day-'+p.day]};
  }catch{return stop('daytime_evidence_invalid');}
}
// A signed permit plus a held lease permits only a CAS attempt, never writes.
export function buildDaytimePlan(source){
  const result=evaluate(source,false);
  return result.status==='candidate'?result.plan:result;
}
// The actual guard allows one create only after the durable CAS.
export function chooseDaytimeBlock(source){
  const r=evaluate(source,true);
  if(r.status!=='candidate')return r;
  if(!source.plan)return stop('daytime_plan_missing');
  return {status:'execute',kind:'create',daytimePolicy:DAYTIME_POLICY,task:r.task,branch:r.plan.branch,
    parentSha:r.plan.commit,slot:r.slot,deadlineAt:r.deadlineAt,lease:r.lease,permitDigest:r.permitDigest,reservationMarkers:r.markers};
}
// Adapter contract: readSource re-reads authenticated receipt, current main,
// histories, open PRs and verified controller lease. compareAndClaim must be
// an atomic repository-wide lease + per-night claim CAS, not a blind write.
// An ambiguous response is not retried; no automatic release/reassignment.
export async function claimDaytimeBlock({readSource,compareAndClaim}){
  try{
    const source=await readSource(),r=evaluate(source,false);
    if(r.status!=='candidate')return r;
    if(!source.plan)return stop('daytime_plan_missing');
    const claimed=await compareAndClaim({scope:REPO,leaseId:r.lease.id,holder:r.lease.holder,
      fence:r.lease.fence,expectedRevision:r.lease.revision,night:r.lease.night,expectedClaimRevision:r.lease.claimRevision,
      claimId:r.permitDigest,taskId:r.task.id,deadlineAt:r.deadlineAt});
    if(claimed!==true)return stop('daytime_claim_conflict');
    const selected=chooseDaytimeBlock(await readSource());
    if(selected.status==='execute'&&selected.permitDigest!==r.permitDigest)return stop('daytime_claim_changed');
    return selected;
  }catch{return stop('daytime_claim_unverified');}
}

// The owner approves this policy once. Monitor binds the live receipt and
// reservation to its pinned signing key; individual SHAs/runs need no prompts.
export const STANDING_DAYTIME_POLICY=Object.freeze({
  id:'motil-owner-standing-daytime-v1',repository:REPO,repositoryId:REPO_ID,
  window:'08:30-18:00 America/Santiago',maxTasksPerNight:1,controller:'Monitor',
  maxPaidModelMicros:0,autoMerge:'complete-release-ci-and-vercel-verification'
});
export const STANDING_DAYTIME_DIGEST=hash(JSON.stringify(STANDING_DAYTIME_POLICY));
export const STANDING_MONITOR_KEY='ed25519:MCowBQYDK2VwAyEAYu1bHXwkXKTv03Ubgx4R_qOaeFL8G8hRDn6XDx55iBk';
const STANDING_ACTOR='375145118';
function standingPolicy(a,p){
  return p.authorityDigest===STANDING_DAYTIME_DIGEST&&a.authority.authorizationKind===STANDING_DAYTIME_POLICY.id&&
    a.publicKey===STANDING_MONITOR_KEY&&p.actorId===STANDING_ACTOR;
}
const RELEASE_STEPS=['Run pnpm install --frozen-lockfile','Run pnpm security:secrets','Certify availability concurrency with two PostgreSQL sessions','Run pnpm build','Built candidate critical workflows (isolated)','Public desktop and mobile production smoke'];
// Pure evidence gate. The controller must read these facts directly from
// GitHub/Vercel and repeat this check immediately before a SHA-conditional merge.
export function checkDaytimeMergeEvidence({selection,currentMain,pr,open,files,commit,releaseRun,jobPage,deployments,baseDeployments,vercelInventoryComplete}={}){
  try{
    if(selection?.status!=='execute'||selection.kind!=='create'||selection.daytimePolicy!==DAYTIME_POLICY||
      selection.parentSha!==currentMain||!SHA.test(currentMain)||!pr||pr.state!=='open'||typeof pr.draft!=='boolean'||
      !Number.isSafeInteger(pr.number)||pr.number<=0||pr.base?.ref!=='main'||pr.base?.sha!==currentMain||
      pr.base?.repo?.full_name!==REPO||pr.head?.repo?.full_name!==REPO||pr.head?.ref!==selection.branch||
      !SHA.test(pr.head?.sha)||pr.mergeable!==true||pr.commits!==1||
      !Array.isArray(open)||open.length!==1||open[0].number!==pr.number||open[0].head?.sha!==pr.head.sha||
      !Array.isArray(selection.reservationMarkers)||selection.reservationMarkers.some(line=>String(pr.body??'').split(/\r?\n/).filter(x=>x===line).length!==1))return stop('merge_pr_changed');
    if(!Array.isArray(files)||!Array.isArray(selection.task?.paths)||files.length!==pr.changed_files||
      files.length<2||files.length>selection.task.paths.length||!files.some(f=>f.filename?.startsWith('tests/'))||
      new Set(files.map(f=>f.filename)).size!==files.length||files.some(f=>!selection.task.paths.includes(f.filename)||!['added','modified'].includes(f.status)||f.previous_filename))return stop('merge_scope_changed');
    if(commit?.sha!==pr.head.sha||!Array.isArray(commit.parents)||commit.parents.length!==1||commit.parents[0].sha!==currentMain)return stop('merge_commit_changed');
    const run=releaseRun,jobs=jobPage?.jobs,job=jobs?.filter(j=>j.name==='verify');
    if(!run||run.repository?.id!==REPO_ID||run.repository?.full_name!==REPO||run.path!=='.github/workflows/production-release-gate.yml'||
      run.head_sha!==pr.head.sha||run.event!=='pull_request'||run.run_attempt!==1||run.status!=='completed'||run.conclusion!=='success'||
      !ID.test(String(run.id))||run.head_branch!==pr.head.ref||run.head_repository?.id!==REPO_ID||run.head_repository?.full_name!==REPO||
      !Array.isArray(run.pull_requests)||run.pull_requests.some(p=>p.number!==pr.number||p.head?.sha!==pr.head.sha)||
      !Array.isArray(jobs)||jobPage.total_count!==jobs.length||jobs.some(j=>j.status!=='completed'||j.conclusion!=='success')||
      job.length!==1||job[0].head_sha!==pr.head.sha||String(job[0].run_id)!==String(run.id)||job[0].run_attempt!==1||
      RELEASE_STEPS.some(name=>job[0].steps?.filter(s=>s.name===name&&s.conclusion==='success').length!==1))return stop('merge_ci_not_green');
    const projects=['v0-erpminia','v0-erpminia-br1j'];
    const matches=(d,sha)=>projects.includes(d.name)&&d.meta?.githubOrg==='juanvialcomber'&&d.meta?.githubRepo==='v0-erpminia'&&
      d.meta?.githubCommitSha===sha&&typeof d.inspectorUrl==='string'&&d.inspectorUrl.startsWith('https://vercel.com/');
    if(vercelInventoryComplete!==true||!Array.isArray(deployments)||!Array.isArray(baseDeployments)||
      !projects.every(name=>baseDeployments.some(d=>matches(d,currentMain)&&d.name===name&&d.target==='production'&&d.state==='READY')))return stop('merge_vercel_inventory_unverified');
    // Some MOTIL projects deploy only on main. An explicitly verified empty
    // head inventory is not a failed preview. When a preview exists, require
    // READY and exact head, never ignore a failed or pending preview.
    if(deployments.some(d=>!matches(d,pr.head.sha)||d.target==='production'||d.meta?.githubCommitRef!==pr.head.ref||d.state!=='READY'))return stop('merge_vercel_not_green');
    return {status:'merge_candidate',prNumber:pr.number,expectedHeadSha:pr.head.sha,expectedBaseSha:currentMain,ciRunId:String(run.id),postMergeVercelRequired:true};
  }catch{return stop('merge_evidence_invalid');}
}

// No merge on a legacy one-time permit or expired/changed controller claim.
export function chooseDaytimeAutoMerge(source,evidence){
  try{
    const verified=verifiedPermit(source),a=source.daytimeAuthorization;
    if(!verified||!standingPolicy(a,verified.p))return stop('merge_standing_authority_required');
    const {p,permitDigest}=verified,tasks=validateManifest(JSON.parse(source.rawManifest)),failure=failureValid(source,p,tasks);
    if(!failure||!auditValid(source,p,failure)||!leaseValid(source,p,permitDigest,true))return stop('merge_claim_unverified');
    const task=tasks.find(t=>t.id===p.taskId);
    if(!task||!failure.pendingTaskIds.includes(task.id))return stop('merge_scope_changed');
    const selection={status:'execute',kind:'create',daytimePolicy:DAYTIME_POLICY,parentSha:p.baseSha,task,
      branch:'codex/motil-value-'+task.id,reservationMarkers:['MOTIL_VALUE_RUN='+p.runId,'MOTIL_VALUE_NIGHT='+p.night,'MOTIL_VALUE_BASE='+p.baseSha,'MOTIL_VALUE_DAYTIME='+DAYTIME_POLICY,'MOTIL_VALUE_DAYTIME_PERMIT='+permitDigest,'MOTIL_VALUE_TASK='+task.id,'MOTIL_VALUE_SLOT='+p.night+'-day-'+p.day]};
    return checkDaytimeMergeEvidence({...evidence,currentMain:source.currentMain,selection});
  }catch{return stop('merge_evidence_invalid');}
}

// A single authenticated Monitor row supplies all standing authorization and
// lease fields. The caller provides fresh GitHub facts; no per-run approval
// object or manually entered SHA is required.
export function standingDaytimeSource({record,github,now=new Date(),controllerRecordVerified=false,executionIdentityVerified=false}={}){
  try{
    const r=record,q=r?.result,p=q?.permit,w=daytimeWindow(now);
    if(controllerRecordVerified!==true||executionIdentityVerified!==true||!w||!r||
      !['READY','CLAIMED'].includes(r.state)||r.night!==w.night||r.sha!==github?.currentMain||
      r.manifest_digest!==p?.manifestDigest||r.task_id!==p.taskId||r.run_id!==p.runId||r.nonce!==p.nonce||
      q.publicKey!==STANDING_MONITOR_KEY||q.authority?.authorizationKind!==STANDING_DAYTIME_POLICY.id||
      typeof q.signature!=='string'||q.permitDigest!==hash(JSON.stringify([daytimePermitPayload(p),q.signature]))||
      github.auditInventoryComplete!==true||github.completionInventoryVerified!==true||
      github.completionInventorySha!==r.sha||!Array.isArray(github.auditRuns))return stop('standing_controller_unverified');
    const claimed=r.state==='CLAIMED',revision=Number(r.revision),expected=p.leaseRevision+(claimed?1:0);
    if(!Number.isSafeInteger(revision)||revision!==expected||p.claimRevision+(claimed?1:0)!==revision||
      (claimed?r.claim_id!==q.permitDigest:r.claim_id!==null))return stop('standing_controller_claim_changed');
    const a=q.audit,live=github.auditRuns.find(x=>x.id===p.runId);
    if(!live||live.sha!==a.sha||live.event!==a.event||live.attempt!==a.attempt||live.createdAt!==a.createdAt||
      live.status!==a.status||live.conclusion!==a.conclusion||live.workflow!==a.workflow||live.candidate!==true||
      live.repository!==a.repository||live.headBranch!==a.headBranch)return stop('standing_live_audit_changed');
    const bytes=(b,d)=>{if(typeof b!=='string'||b.length>87384)return null;const x=Buffer.from(b,'base64');return x.toString('base64')===b&&hash(x)===d?x:null};
    const reportBytes=bytes(q.reportBase64,p.reportDigest),intentReceiptBytes=bytes(q.intentReceiptBase64,p.intentReceiptDigest),failureBytes=bytes(q.failureBase64,p.failureDigest);
    if(!reportBytes||!intentReceiptBytes||!failureBytes)return stop('standing_receipt_bytes_invalid');
    const lease={scope:REPO,id:p.leaseId,holder:p.executorId,fence:p.fence,revision,expiresAt:p.leaseExpiresAt,state:claimed?'claimed':'held',claimId:claimed?q.permitDigest:null,taskId:claimed?p.taskId:null};
    const nightClaim={scope:REPO,night:p.night,revision,state:claimed?'claimed':'unclaimed',claimId:lease.claimId,taskId:lease.taskId,holder:claimed?p.executorId:null,fence:claimed?p.fence:null};
    const source={...github,now,audit:a,daytimeAuthorization:{permit:p,signature:q.signature,publicKey:q.publicKey,authority:q.authority,reportBytes,intentReceiptBytes,failureBytes,lease,nightClaim,
      claimLedgerVerified:true,executorId:p.executorId,executionIdentityVerified:true,leaseSnapshotVerified:true,auditArtifactsVerified:true,failureSourceVerified:true,completionInventoryVerified:true,completionInventorySha:github.currentMain}};
    if(!verifiedPermit(source))return stop('standing_controller_unverified');
    return source;
  }catch{return stop('standing_controller_unverified');}
}
