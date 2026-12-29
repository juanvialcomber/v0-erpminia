import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {createReport,CHECKS} from '../scripts/motil-nightly-report.mjs';
import {buildAuditOnlyPlan,chooseValue,validateManifest,SIX_SLOT_POLICY} from '../scripts/motil-nightly-value-plan.mjs';
import {chooseHourlyBlock,continuousOfficialNext,CONTINUOUS_POLICY} from '../scripts/motil-nightly-hourly-block.mjs';
import {AUDIT_ONLY_POLICY} from '../scripts/motil-nightly-audit-only-quality.mjs';
const rawManifest=readFileSync(new URL('../docs/motil-nightly-value-backlog.json',import.meta.url),'utf8'),manifest=JSON.parse(rawManifest);
const base='a'.repeat(40),night='2026-12-29',runId='123',nonce='01234567-1234-4234-8234-123456789abc',actorId='111';
const hash=x=>'sha256:'+createHash('sha256').update(x).digest('hex');
const digest='sha256:'+'b'.repeat(64),queueDigest='sha256:'+'c'.repeat(64),manifestDigest=hash(rawManifest);
const now=new Date('2026-12-30T02:22:00Z'),reportAt=new Date('2026-12-30T00:34:00Z'),expiresAt=Date.parse('2026-12-30T05:15:00Z');
const completed=new Set((manifest.daytimeCompleted??[]).map(x=>x.taskId)),allowed=validateManifest(manifest).filter(t=>!completed.has(t.id)).slice(0,3);
const taskIds=allowed.map(x=>x.id);
const run={sha:base,id:runId,attempt:1,event:'workflow_dispatch',workflow:'.github/workflows/motil-audit-only.yml',workflowId:'472915404',actorId,triggeringActorId:actorId,nonce,status:'completed',conclusion:'success',createdAt:'2026-12-30T00:30:00Z'};
const report=createReport({GITHUB_REPOSITORY:manifest.repository,GITHUB_SHA:base,GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:'1',GITHUB_EVENT_NAME:'workflow_dispatch',...Object.fromEntries(CHECKS.map(([,k])=>[k,'success']))},reportAt),reportBytes=Buffer.from(JSON.stringify(report));
const keys=generateKeyPairSync('ed25519'),publicKey='ed25519:'+keys.publicKey.export({type:'spki',format:'der'}).toString('base64url');
const quality={protocol:AUDIT_ONLY_POLICY,repository:manifest.repository,repositoryId:1424367802,workflow:run.workflow,workflowId:run.workflowId,night,sha:base,runId,actorId,nonce,intentDigest:digest,auditDigest:hash(reportBytes),intentReceiptDigest:digest,authorityDigest:digest,queueDigest,manifestDigest,maxBlocks:3,taskIds,reportGeneratedAt:reportAt.getTime(),issuedAt:Date.parse('2026-12-30T00:35:00Z'),expiresAt};
const canonical=x=>JSON.stringify([x.protocol,x.repository,x.repositoryId,x.workflow,x.workflowId,x.night,x.sha,x.runId,x.actorId,x.nonce,x.intentDigest,x.auditDigest,x.intentReceiptDigest,x.authorityDigest,x.queueDigest,x.manifestDigest,x.maxBlocks,x.taskIds,x.reportGeneratedAt,x.issuedAt,x.expiresAt]);
const signQuality=x=>'ed25519:'+sign(null,Buffer.from(canonical(x)),keys.privateKey).toString('hex');
const authority={sourceVerified:true,ownerApproved:true,signedCronVerified:true,legacyScheduleDisabled:true,singleControllerVerified:true,appIdentityVerified:true,repo:'motil',night,sha:base,appActorId:actorId,authorityDigest:digest,queueDigest,maxBlocks:3,taskIds,publicKeyDigest:hash(publicKey),expiresAt};
const auditOnly={quality,signature:signQuality(quality),publicKey,authority,reportBytes,report,planVerified:true,ledgerVerified:true};
const read={main:async()=>base,open:async()=>[],history:async()=>[],branch:async()=>false,pull:async id=>{const d=manifest.daytimeCompleted.find(x=>x.pr===id);return {number:id,state:'closed',merged:true,merged_at:'2026-12-27T12:00:00Z',merge_commit_sha:d.mergeSha,base:{ref:'main',repo:{full_name:manifest.repository}},head:{ref:d.branch,repo:{full_name:manifest.repository}}};},contains:async()=>true};
const planFor=(opts={})=>buildAuditOnlyPlan({rawManifest,report,run,now,read,auditOnly,...opts});
const audit={...run,night,reportGeneratedAt:report.generatedAt,reportUploaded:true,planUploaded:false,allTenChecksPassed:true};
const histories=Object.fromEntries(manifest.tasks.map(t=>[t.id,[]])),branches=Object.fromEntries(manifest.tasks.map(t=>[t.id,false]));
const cont=(i,head,pr=null)=>({ownerApproved:true,policy:CONTINUOUS_POLICY,checkpointVerified:true,night,runId,baseSha:base,manifestDigest:manifestDigest.slice(7),expiresAt:new Date(expiresAt).toISOString(),cursor:i,expectedHead:head,prNumber:pr,taskId:taskIds[i]});
function context(plan){return {rawManifest,plan,audit,currentMain:base,now,currentPR:null,open:[],history:histories,branches,auditInventoryComplete:true,auditRuns:[{id:runId,sha:base,event:'workflow_dispatch',attempt:1,createdAt:run.createdAt,status:'completed',conclusion:'success',candidate:true}],auditOnlyAuthorization:auditOnly,continuousAuthorization:cont(0,base)};}
test('signed quality produces current-night plan of exactly three owner tasks despite manifest cap six; ordinary diagnostic still rejected',async()=>{
 const p=await planFor();assert.equal(p.status,'candidate',JSON.stringify(p));assert.equal(p.maxBlocks,3);assert.deepEqual(p.tasks.map(x=>x.id),taskIds);assert.equal(p.auditOnly.protocol,AUDIT_ONLY_POLICY);assert.equal(p.runId,runId);
 assert.equal((await chooseValue({manifest,report,run,now,read})).status,'no_action');
 const declined=await planFor({auditOnly:{...auditOnly,authority:{...authority,ownerApproved:false}}});assert.equal(declined.status,'no_action');
});
test('source producer rejects tampered envelope, wrong actor, unapproved public key, retired signed task or active PR',async()=>{
 for(const patch of [{auditOnly:{...auditOnly,quality:{...quality,sha:'b'.repeat(40)}}},{run:{...run,actorId:'343995329'}},{auditOnly:{...auditOnly,authority:{...authority,publicKeyDigest:digest}}},{read:{...read,history:async b=>b.endsWith(taskIds[0])?[{created_at:'2026-12-25T10:00:00Z',body:''}]:[]}},{read:{...read,open:async()=>[{number:123,draft:true}]}}])assert.equal((await planFor(patch)).status,'no_action');
});
test('official continuous selector delivers three ordered candidates on same draft only after exact CI, no legacy append',async()=>{
 const plan=await planFor();let x=context(plan);
 for(let i=0;i<3;i++){
  const r=chooseHourlyBlock(x);assert.equal(r.status,'execute',JSON.stringify(r));assert.equal(r.task.id,taskIds[i]);assert.equal(r.slot,night+'-step-'+(i+1));assert.equal(r.auditOnlyPolicy,AUDIT_ONLY_POLICY);
  const head=(i+1).toString().repeat(40),body=(x.currentPR?.body??['MOTIL_VALUE_RUN='+runId,'MOTIL_VALUE_NIGHT='+night,'MOTIL_VALUE_BASE='+base,'MOTIL_VALUE_CAPACITY='+SIX_SLOT_POLICY,'MOTIL_VALUE_CONTINUOUS='+CONTINUOUS_POLICY,'MOTIL_VALUE_AUDIT_ONLY='+r.auditOnlyQualityDigest].join('\n'))+'\nMOTIL_VALUE_TASK='+r.task.id+'\nMOTIL_VALUE_SLOT='+r.slot;
  const pr={number:900,state:'open',draft:true,base:{ref:'main'},head:{ref:plan.branch,sha:head},body};
  x={...x,now:new Date(x.now.getTime()+120000),currentPR:pr,open:[pr],history:{...histories,[taskIds[0]]:[pr]},branches:{...branches,[taskIds[0]]:true},commits:[...(x.commits??[]),{sha:head,parentSha:r.parentSha,taskId:r.task.id,files:r.task.paths}],ci:{sha:head,event:'pull_request',conclusion:'success',allReleaseChecksPassed:true},continuousAuthorization:cont(i+1,head,900)};
  assert.equal(chooseHourlyBlock({...x,auditOnlyAuthorization:undefined}).status,'no_action');
  if(i<2)assert.equal(chooseHourlyBlock({...x,ci:{...x.ci,conclusion:'failure'}}).reason,'prior_ci_not_green');
 }
 assert.equal(chooseHourlyBlock(x).status,'no_action');
});
test('audit-only selector gate rejects missing verified ledger, proof digest, wrong audit run, capacity or expiry',async()=>{
 const p=await planFor(),x=context(p);
 for(const patch of [{auditOnlyAuthorization:{...auditOnly,ledgerVerified:false}},{auditOnlyAuthorization:{...auditOnly,planVerified:false}},{plan:{...p,auditOnly:{...p.auditOnly,qualityDigest:digest}}},{audit:{...audit,nonce:'wrong'}},{plan:{...p,maxBlocks:6}},{now:new Date(expiresAt)}])assert.equal(chooseHourlyBlock({...x,...patch}).status,'no_action');
});
test('Monitor official bridge returns exact next action and signed policy marker from actual selector',async()=>{
 const plan=await planFor(),source={...context(plan),continuousAuthorization:undefined};const checkpoint={plan:{repo:'motil',sha:base,night,runId,planDigest:manifestDigest,queueDigest,auditDigest:quality.auditDigest,authorityDigest:quality.authorityDigest,maxBlocks:3,opensAt:Date.parse('2026-12-30T02:15:00Z'),deadline:expiresAt,expiresAt,tasks:plan.tasks.map(t=>({id:t.id}))},cursor:0,headSha:base,prNumber:null,terminal:false,active:null};
 const r=continuousOfficialNext({source,checkpoint,checkpointVerified:true,ownerAuthorization:{...cont(0,base)}});
 assert.equal(r.status,'execute',JSON.stringify(r));assert.equal(r.officialNext.taskId,taskIds[0]);assert.equal(r.auditOnlyPolicy,AUDIT_ONLY_POLICY);
 assert.equal(continuousOfficialNext({source,checkpoint:{...checkpoint,plan:{...checkpoint.plan,queueDigest:digest}},checkpointVerified:true,ownerAuthorization:{...cont(0,base)}}).reason,'audit_only_checkpoint_digest_mismatch');
});
test('audit-only zero other PRs applies even to previously protected draft; missing authorization cannot invoke new producer',async()=>{
 const protectedDraft={number:311,draft:true,head:{sha:manifest.protectedDraft.head},base:{ref:'main'}};
 assert.equal((await planFor({read:{...read,open:async()=>[protectedDraft]}})).reason,'review_pending');
 const plan=await planFor();assert.equal(chooseHourlyBlock({...context(plan),open:[protectedDraft]}).reason,'review_pending');
 assert.equal((await planFor({auditOnly:undefined})).reason,'audit_only_authorization_required');
});
