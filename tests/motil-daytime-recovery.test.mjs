import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {DAYTIME_POLICY,daytimeWindow,daytimePermitPayload,buildDaytimePlan,claimDaytimeBlock} from '../scripts/motil-daytime-recovery.mjs';
import {chooseHourlyBlock} from '../scripts/motil-nightly-hourly-block.mjs';
import {validateManifest} from '../scripts/motil-nightly-value-plan.mjs';
import {CHECKS,createReport} from '../scripts/motil-nightly-report.mjs';

const rawManifest=readFileSync(new URL('../docs/motil-nightly-value-backlog.json',import.meta.url),'utf8'),manifest=JSON.parse(rawManifest);
const repo=manifest.repository,base='a'.repeat(40),old='b'.repeat(40),night='2026-12-28',day='2026-12-29',runId='123',actorId='111';
const now=new Date('2026-12-29T12:30:00Z'),at=s=>Date.parse(s),reportAt=at('2026-12-29T12:20:00Z'),issuedAt=at('2026-12-29T12:22:00Z'),expiresAt=at('2026-12-29T13:00:00Z');
const nonce='01234567-1234-4234-8234-123456789abc',leaseId='12345678-1234-4234-8234-123456789abc',executorId='codex-daytime';
const workflow='.github/workflows/motil-audit-only.yml',workflowId='472915404';
const hash=x=>'sha256:'+createHash('sha256').update(x).digest('hex'),digest='sha256:'+'b'.repeat(64);
const keys=generateKeyPairSync('ed25519'),publicKey='ed25519:'+keys.publicKey.export({type:'spki',format:'der'}).toString('base64url');
const signPermit=p=>'ed25519:'+sign(null,Buffer.from(daytimePermitPayload(p)),keys.privateKey).toString('hex');
const tasks=validateManifest(manifest),completed=new Set((manifest.daytimeCompleted??[]).map(x=>x.taskId)),pending=tasks.filter(t=>!completed.has(t.id));
const failed={id:'122',sha:old,event:'schedule',attempt:1,repository:repo,headBranch:'main',workflow:'.github/workflows/motil-nightly-quality.yml',status:'completed',conclusion:'failure',candidate:false,createdAt:'2026-12-29T07:09:00Z'};
const audit={id:runId,sha:base,event:'workflow_dispatch',attempt:1,repository:repo,repositoryId:1424367802,headBranch:'main',workflow,workflowId,actor:'monitor-app[bot]',triggeringActor:'monitor-app[bot]',actorId,triggeringActorId:actorId,nonce,status:'completed',conclusion:'success',candidate:true,createdAt:'2026-12-29T12:15:00Z',reportUploaded:true,allTenChecksPassed:true};
const makeReport=()=>createReport({GITHUB_REPOSITORY:repo,GITHUB_SHA:base,GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:'1',GITHUB_EVENT_NAME:'workflow_dispatch',...Object.fromEntries(CHECKS.map(([,key])=>[key,'success']))},new Date(reportAt));
const makeFailure=()=>({protocol:DAYTIME_POLICY,repository:repo,night,status:'terminal',reason:'audit_failed',runId:failed.id,observedAt:at('2026-12-29T11:45:00Z'),inventoryComplete:true,noActiveExecutor:true,pendingTaskIds:pending.map(t=>t.id),runs:[failed]});
function makeSource({failure=makeFailure(),report=makeReport(),receiptPatch={},permitPatch={},authorityPatch={},taskId=pending[0].id,auditRuns=[...failure.runs,audit]}={}){
  const reportBytes=Buffer.from(JSON.stringify(report)),failureBytes=Buffer.from(JSON.stringify(failure));
  const receipt={schemaVersion:1,kind:'n3-audit-only-v1',repository:repo,sha:base,runId,runAttempt:1,event:'workflow_dispatch',actor:audit.actor,actorId,triggeringActor:audit.triggeringActor,workflowRef:repo+'/'+workflow+'@refs/heads/main',night,nonce,reportArtifact:'motil-nightly-report',reportSha256:hash(reportBytes),reportOutcome:'passed',generatedAt:'2026-12-29T12:21:00Z',...receiptPatch};
  const intentReceiptBytes=Buffer.from(JSON.stringify(receipt));
  const permit={protocol:DAYTIME_POLICY,repository:repo,repositoryId:1424367802,workflow,workflowId,night,day,baseSha:base,manifestDigest:hash(rawManifest),taskId,runId,actorId,nonce,reportDigest:hash(reportBytes),intentReceiptDigest:hash(intentReceiptBytes),failureDigest:hash(failureBytes),authorityDigest:digest,leaseId,executorId,fence:7,leaseRevision:10,claimRevision:0,leaseExpiresAt:expiresAt,reportGeneratedAt:reportAt,issuedAt,expiresAt,...permitPatch};
  const authority={sourceVerified:true,ownerApproved:true,singleControllerVerified:true,sharedLeaseVerified:true,nightlyQuiescedVerified:true,appIdentityVerified:true,protocol:DAYTIME_POLICY,repository:repo,night,day,baseSha:base,manifestDigest:permit.manifestDigest,runId,taskId,failureDigest:permit.failureDigest,authorityDigest:digest,appActorId:actorId,publicKeyDigest:hash(publicKey),expiresAt,...authorityPatch};
  const lease={scope:repo,id:leaseId,holder:executorId,fence:7,revision:10,expiresAt,state:'held',claimId:null,taskId:null};
  const nightClaim={scope:repo,night,revision:0,state:'unclaimed',claimId:null,taskId:null,holder:null,fence:null};
  const daytimeAuthorization={permit,signature:signPermit(permit),publicKey,authority,reportBytes,intentReceiptBytes,failureBytes,lease,nightClaim,claimLedgerVerified:true,executorId,executionIdentityVerified:true,leaseSnapshotVerified:true,auditArtifactsVerified:true,failureSourceVerified:true,completionInventoryVerified:true,completionInventorySha:base};
  const history=Object.fromEntries(tasks.map(t=>[t.id,[]])),branches=Object.fromEntries(tasks.map(t=>[t.id,false]));
  return {rawManifest,currentMain:base,now,audit,auditRuns,auditInventoryComplete:true,open:[],history,branches,currentPR:null,daytimeAuthorization};
}
const withAuth=(x,patch)=>({...x,daytimeAuthorization:{...x.daytimeAuthorization,...patch}});
function makeClaimed(x,plan=buildDaytimePlan(x)){
  const a=x.daytimeAuthorization;
  return {...withAuth(x,{lease:{...a.lease,state:'claimed',revision:a.permit.leaseRevision+1,claimId:plan.daytime.permitDigest,taskId:a.permit.taskId},nightClaim:{...a.nightClaim,state:'claimed',revision:a.permit.claimRevision+1,claimId:plan.daytime.permitDigest,taskId:a.permit.taskId,holder:a.permit.executorId,fence:a.permit.fence}}),plan};
}
const deny=(x,reason)=>assert.deepEqual(chooseHourlyBlock(x),{status:'no_action',reason});
const prFor=(task,body='',number=900)=>({number,state:'closed',created_at:'2026-12-29T02:30:00Z',head:{ref:'codex/motil-value-'+task.id,repo:{full_name:repo}},base:{ref:'main',repo:{full_name:repo}},body});

test('separate window is 08:30–18:00 Chile, previous calendar night, summer and winter',()=>{
  for(const [time,expected] of [['2026-12-29T11:29:59Z',null],['2026-12-29T11:30:00Z',{night,day}],['2026-12-29T20:59:59Z',{night,day}],['2026-12-29T21:00:00Z',null],['2027-07-02T12:29:59Z',null],['2027-07-02T12:30:00Z',{night:'2027-07-01',day:'2027-07-02'}],['2027-07-02T22:00:00Z',null]])assert.deepEqual(daytimeWindow(new Date(time)),expected);
  assert.equal(daytimeWindow(new Date('invalid')),null);
});
test('failed night plus fresh signed audit-only receipt selects only one genuinely pending task; no legacy admission',()=>{
  const x=makeSource(),plan=buildDaytimePlan(x);
  assert.equal(plan.status,'candidate');assert.equal(plan.maxBlocks,1);assert.deepEqual(plan.tasks,[pending[0]]);
  assert.equal(plan.night,night);assert.equal(plan.commit,base);
  deny({...x,plan},'daytime_lease_invalid');
  const c=makeClaimed(x,plan),r=chooseHourlyBlock(c);
  assert.equal(r.status,'execute');assert.equal(r.kind,'create');assert.equal(r.parentSha,base);assert.equal(r.task.id,pending[0].id);
  assert.equal(r.slot,night+'-day-'+day);assert.equal(r.deadlineAt,new Date(expiresAt).toISOString());
  assert.ok(r.reservationMarkers.includes('MOTIL_VALUE_DAYTIME='+DAYTIME_POLICY));
  deny({...c,daytimeAuthorization:undefined},'daytime_legacy_consumer_denied');
  deny({...c,continuousAuthorization:{}},'daytime_mixed_authorization');
  deny({...c,plan:{...plan,maxBlocks:6}},'daytime_plan_changed');
  deny({...c,plan:undefined},'daytime_plan_missing');
});
test('fresh exact SHA, bounded approval, owner proof, signed permit and pinned signing key cannot be bypassed',()=>{
  const x=makeSource(),c=makeClaimed(x),a=c.daytimeAuthorization;
  for(const p of [{ownerApproved:false},{sourceVerified:false},{singleControllerVerified:false},{sharedLeaseVerified:false},{nightlyQuiescedVerified:false},{appIdentityVerified:false},{taskId:'wrong'},{runId:'999'},{failureDigest:digest},{baseSha:old},{publicKeyDigest:digest},{expiresAt:now.getTime()}])
    deny(withAuth(c,{authority:{...a.authority,...p}}),'daytime_authorization_invalid');
  deny({...c,currentMain:old},'daytime_authorization_invalid');
  deny({...c,rawManifest:rawManifest+'\n'},'daytime_authorization_invalid');
  deny({...c,now:new Date(expiresAt)},'daytime_authorization_invalid');
  deny(withAuth(c,{permit:{...a.permit,taskId:pending[1].id}}),'daytime_authorization_invalid');
  deny(withAuth(c,{signature:'ed25519:'+'0'.repeat(128)}),'daytime_authorization_invalid');
  for(const p of [{reportGeneratedAt:reportAt-6*3600000},{issuedAt:now.getTime()+1},{expiresAt:issuedAt+3600001},{night:'2026-12-27'}])
    assert.equal(buildDaytimePlan(makeSource({permitPatch:p})).status,'no_action');
});
test('requires exact real audit-only report, intent receipt, attempt and full ten-control result',()=>{
  const c=makeClaimed(makeSource());
  for(const p of [{attempt:2},{sha:old},{triggeringActorId:'222'},{headBranch:'other'},{workflow:'.github/workflows/motil-nightly-quality.yml'},{workflowId:'1'},{nonce:leaseId},{reportUploaded:false},{allTenChecksPassed:false},{conclusion:'failure'}])
    deny({...c,audit:{...audit,...p}},'daytime_receipt_invalid');
  deny(withAuth(c,{auditArtifactsVerified:false}),'daytime_receipt_invalid');
  deny(withAuth(c,{reportBytes:Buffer.from('forged')}),'daytime_receipt_invalid');
  deny(withAuth(c,{intentReceiptBytes:Buffer.from('forged')}),'daytime_receipt_invalid');
  for(const receiptPatch of [{night:day},{nonce:leaseId},{sha:old},{reportSha256:digest},{triggeringActor:'other'},{generatedAt:'2026-12-29T12:23:00Z'}])
    assert.equal(buildDaytimePlan(makeSource({receiptPatch})).reason,'daytime_receipt_invalid');
  for(const report of [{...makeReport(),counts:{passed:9,failed:1,incomplete:0}},{...makeReport(),steps:makeReport().steps.slice(0,9)},{...makeReport(),commit:old}])
    assert.equal(buildDaytimePlan(makeSource({report})).reason,'daytime_receipt_invalid');
});
test('real failure evidence and complete re-read inventory, including late natural and alternate SHA, are mandatory',()=>{
  const c=makeClaimed(makeSource());
  deny(withAuth(c,{failureSourceVerified:false}),'daytime_failure_unverified');
  deny({...c,auditInventoryComplete:false},'daytime_receipt_invalid');
  deny({...c,auditRuns:[audit]},'daytime_receipt_invalid');
  deny({...c,auditRuns:[failed,audit,{...audit,id:'124',sha:old,candidate:true}]},'daytime_receipt_invalid');
  deny({...c,auditRuns:[failed,audit,{...audit,id:'124',status:'in_progress',candidate:null}]},'daytime_receipt_invalid');
  for(const failure of [{...makeFailure(),status:'pending'},{...makeFailure(),noActiveExecutor:false},{...makeFailure(),inventoryComplete:false},{...makeFailure(),runId:'999'},{...makeFailure(),pendingTaskIds:['unapproved']}])
    assert.equal(buildDaytimePlan(makeSource({failure})).reason,'daytime_failure_unverified');
  const missing={...makeFailure(),reason:'audit_missing',runId:null,runs:[]};
  assert.equal(buildDaytimePlan(makeSource({failure:missing})).status,'candidate');
});
test('one closed daytime claim, reserved tasks, completed MIN-02, orphan branches and other open PRs prevent duplication',()=>{
  const c=makeClaimed(makeSource()),first=pending[0],second=pending[1];
  deny({...c,open:[{number:745,draft:true}]},'review_pending');
  deny({...c,currentPR:{number:745}},'review_pending');
  deny(withAuth(c,{completionInventorySha:old}),'daytime_completion_unverified');
  deny({...c,branches:{...c.branches,[first.id]:true}},'orphan_branch');
  deny({...c,history:{...c.history,[first.id]:[prFor(first,'MOTIL_VALUE_NIGHT='+night+'\nMOTIL_VALUE_DAYTIME='+DAYTIME_POLICY)]}},'daytime_already_claimed');
  deny({...c,history:{...c.history,[first.id]:[prFor(first)]}},'daytime_task_not_first_pending');
  assert.equal(buildDaytimePlan(makeSource({taskId:second.id})).reason,'daytime_task_not_first_pending');
  if(completed.size)assert.equal(buildDaytimePlan(makeSource({taskId:[...completed][0]})).reason,'daytime_task_not_first_pending');
  const x=makeSource({taskId:second.id});x.history[first.id]=[prFor(first,'MOTIL_VALUE_TASK='+first.id)];
  assert.equal(buildDaytimePlan(x).tasks[0].id,second.id);
});
test('lease must belong to verified executor, exact fence, revision and claim; no claim without shared CAS',()=>{
  const c=makeClaimed(makeSource()),a=c.daytimeAuthorization;
  deny(withAuth(c,{executorId:'competitor'}),'daytime_lease_invalid');
  deny(withAuth(c,{executionIdentityVerified:false}),'daytime_lease_invalid');
  deny(withAuth(c,{leaseSnapshotVerified:false}),'daytime_lease_invalid');
  deny(withAuth(c,{claimLedgerVerified:false}),'daytime_lease_invalid');
  for(const patch of [{night:day},{revision:0},{state:'unclaimed'},{fence:8},{claimId:digest},{holder:'other'}])
    deny(withAuth(c,{nightClaim:{...a.nightClaim,...patch}}),'daytime_lease_invalid');
  for(const p of [{holder:'competitor'},{fence:8},{revision:12},{scope:'other'},{claimId:digest},{state:'held'},{expiresAt:expiresAt-1},{taskId:'wrong'}])
    deny(withAuth(c,{lease:{...a.lease,...p}}),'daytime_lease_invalid');
});
test('concurrent callers compete via one durable CAS and re-read; only one may create; ambiguous writes never retry',async()=>{
  const x=makeSource();x.plan=buildDaytimePlan(x);
  let current=x,calls=0;
  const readSource=async()=>current;
  const compareAndClaim=async q=>{
    calls++;const {lease:l,nightClaim:n}=current.daytimeAuthorization;
    if(q.expectedRevision!==l.revision||l.state!=='held'||q.fence!==l.fence||q.holder!==l.holder||
      q.night!==n.night||q.expectedClaimRevision!==n.revision||n.state!=='unclaimed')return false;
    current=withAuth(current,{lease:{...l,state:'claimed',revision:l.revision+1,claimId:q.claimId,taskId:q.taskId},nightClaim:{...n,state:'claimed',revision:n.revision+1,claimId:q.claimId,taskId:q.taskId,holder:q.holder,fence:q.fence}});return true;
  };
  const results=await Promise.all([claimDaytimeBlock({readSource,compareAndClaim}),claimDaytimeBlock({readSource,compareAndClaim})]);
  assert.equal(results.filter(r=>r.status==='execute').length,1);
  assert.equal(results.filter(r=>r.reason==='daytime_claim_conflict').length,1);
  assert.equal(calls,2);
  assert.equal((await claimDaytimeBlock({readSource,compareAndClaim})).reason,'daytime_lease_invalid');
  const renewed=makeSource(); // a new holder/lease cannot erase the durable night claim created before a PR
  const oldClaim=current.daytimeAuthorization.nightClaim;
  assert.equal(buildDaytimePlan(withAuth(renewed,{nightClaim:oldClaim})).reason,'daytime_lease_invalid');
  const r=results.find(y=>y.status==='execute');
  const opened={number:901,state:'open',draft:true,body:r.reservationMarkers.join('\n')};
  deny({...current,currentPR:opened,open:[opened]},'review_pending');
  let attempts=0;
  assert.equal((await claimDaytimeBlock({readSource:async()=>x,compareAndClaim:async()=>{attempts++;throw Error('unknown outcome')}})).reason,'daytime_claim_unverified');
  assert.equal(attempts,1);
});
test('revalidate main, receipt, expiry and inventories immediately after CAS before GitHub effects',async()=>{
  const x=makeSource();x.plan=buildDaytimePlan(x);let readCount=0;
  const c=makeClaimed(x,x.plan);
  const r=await claimDaytimeBlock({readSource:async()=>++readCount===1?x:{...c,currentMain:old},compareAndClaim:async()=>true});
  assert.equal(r.reason,'daytime_authorization_invalid');assert.equal(readCount,2);
});

test('standing owner policy may not be counterfeited using a new signing key',async()=>{
  const {STANDING_DAYTIME_DIGEST,STANDING_DAYTIME_POLICY}=await import('../scripts/motil-daytime-recovery.mjs');
  const x=makeSource({permitPatch:{authorityDigest:STANDING_DAYTIME_DIGEST},authorityPatch:{authorityDigest:STANDING_DAYTIME_DIGEST,authorizationKind:STANDING_DAYTIME_POLICY.id}});
  assert.equal(buildDaytimePlan(x).reason,'daytime_authorization_invalid');
});
test('automatic merge evidence requires exact current base, only approved paths, complete release CI and exact Vercel preview',async()=>{
  const {checkDaytimeMergeEvidence,chooseDaytimeAutoMerge}=await import('../scripts/motil-daytime-recovery.mjs');
  const c=makeClaimed(makeSource()),selection=chooseHourlyBlock(c),head='c'.repeat(40);
  const repoMeta={id:1424367802,full_name:repo};
  const pr={number:901,state:'open',draft:true,mergeable:true,commits:1,changed_files:selection.task.paths.length,head:{sha:head,ref:selection.branch,repo:repoMeta},base:{sha:base,ref:'main',repo:repoMeta},body:selection.reservationMarkers.join('\n')};
  const files=selection.task.paths.map(filename=>({filename,status:'modified'}));
  const releaseRun={repository:repoMeta,head_repository:repoMeta,head_branch:selection.branch,path:'.github/workflows/production-release-gate.yml',head_sha:head,event:'pull_request',run_attempt:1,status:'completed',conclusion:'success',id:997,pull_requests:[]};
  const steps=['Run pnpm install --frozen-lockfile','Run pnpm security:secrets','Certify availability concurrency with two PostgreSQL sessions','Run pnpm build','Built candidate critical workflows (isolated)','Public desktop and mobile production smoke'].map(name=>({name,conclusion:'success'}));
  const jobPage={total_count:1,jobs:[{name:'verify',head_sha:head,run_id:997,run_attempt:1,status:'completed',conclusion:'success',steps}]};
  const deployments=[{name:'v0-erpminia',state:'READY',target:'preview',meta:{githubOrg:'juanvialcomber',githubRepo:'v0-erpminia',githubCommitSha:head,githubCommitRef:selection.branch},inspectorUrl:'https://vercel.com/team/project/deploy'}];
  const baseDeployments=['v0-erpminia','v0-erpminia-br1j'].map(name=>({...deployments[0],name,target:'production',meta:{...deployments[0].meta,githubCommitSha:base,githubCommitRef:'main'}}));
  const m={selection,currentMain:base,pr,open:[pr],files,commit:{sha:head,parents:[{sha:base}]},releaseRun,jobPage,deployments,baseDeployments,vercelInventoryComplete:true};
  assert.equal(checkDaytimeMergeEvidence(m).status,'merge_candidate');
  assert.equal(checkDaytimeMergeEvidence({...m,deployments:[]}).status,'merge_candidate');
  assert.equal(checkDaytimeMergeEvidence({...m,deployments:[],vercelInventoryComplete:false}).status,'no_action');
  assert.equal(checkDaytimeMergeEvidence({...m,deployments:[],baseDeployments:[]}).status,'no_action');
  for(const patch of [{currentMain:old},{open:[pr,{number:99}]},{pr:{...pr,mergeable:false}},{files:[...files.slice(1),{filename:'db/forbidden.sql',status:'modified'}]},{commit:{sha:head,parents:[{sha:old}]}},{releaseRun:{...releaseRun,head_sha:old}},{jobPage:{...jobPage,jobs:[{...jobPage.jobs[0],steps:steps.slice(1)}]}},{deployments:[{...deployments[0],state:'ERROR'}]}])
    assert.equal(checkDaytimeMergeEvidence({...m,...patch}).status,'no_action');
  assert.equal(chooseDaytimeAutoMerge(c,m).reason,'merge_standing_authority_required');
});

test('standing source adapter refuses an unauthenticated Monitor row',async()=>{
  const {standingDaytimeSource}=await import('../scripts/motil-daytime-recovery.mjs');
  assert.equal(standingDaytimeSource({record:{state:'READY'},github:{},now}).reason,'standing_controller_unverified');
  assert.equal(standingDaytimeSource({record:{state:'READY'},github:{},now,controllerRecordVerified:true,executionIdentityVerified:true}).reason,'standing_controller_unverified');
});
