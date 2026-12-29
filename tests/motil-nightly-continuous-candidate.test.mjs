import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {chooseHourlyBlock,CONTINUOUS_POLICY,continuousOfficialNext} from '../scripts/motil-nightly-hourly-block.mjs';
import {SIX_SLOT_POLICY} from '../scripts/motil-nightly-value-plan.mjs';
const rawManifest=readFileSync(new URL('../docs/motil-nightly-value-backlog.json',import.meta.url),'utf8'),manifest=JSON.parse(rawManifest);
const night='2026-12-28',base='a'.repeat(40),runId='123',digest=createHash('sha256').update(rawManifest).digest('hex');
const completed=new Set((manifest.daytimeCompleted??[]).map(x=>x.taskId));
const tasks=manifest.tasks.filter(x=>!completed.has(x.id)).slice(0,6);
const plan={schemaVersion:1,status:'candidate',repository:manifest.repository,night,maxBlocks:6,commit:base,runId,runAttempt:1,
 generatedAt:'2026-12-29T02:21:00Z',capacityPolicy:SIX_SLOT_POLICY,manifestDigest:digest,tasks,branch:'codex/motil-value-'+tasks[0].id};
const audit={id:runId,sha:base,attempt:1,event:'schedule',night,createdAt:'2026-12-29T02:17:00Z',reportGeneratedAt:'2026-12-29T02:20:00Z',conclusion:'success',reportUploaded:true,planUploaded:true,allTenChecksPassed:true};
const capacity={ownerApproved:true,night,runId,baseSha:base,manifestDigest:digest,expiresAt:'2026-12-29T05:15:00Z'};
const protectedPR={number:311,draft:true,base:{ref:'main'},head:{sha:manifest.protectedDraft.head}};
const blankHistory=Object.fromEntries(manifest.tasks.map(t=>[t.id,[]])),blankBranches=Object.fromEntries(manifest.tasks.map(t=>[t.id,false]));
const auth=(cursor,head,prNumber=null,extra={})=>({...capacity,policy:CONTINUOUS_POLICY,checkpointVerified:true,cursor,expectedHead:head,prNumber,taskId:tasks[cursor]?.id,...extra});
const initial={rawManifest,plan,audit,currentMain:base,now:new Date('2026-12-29T02:22:00Z'),auditInventoryComplete:true,auditRuns:[{id:runId,sha:base,attempt:1,event:'schedule',createdAt:audit.createdAt,status:'completed',conclusion:'success',candidate:true}],capacityAuthorization:capacity,continuousAuthorization:auth(0,base),open:[protectedPR],history:blankHistory,branches:blankBranches,currentPR:null};
const prBody=['MOTIL_VALUE_RUN='+runId,'MOTIL_VALUE_NIGHT='+night,'MOTIL_VALUE_BASE='+base,'MOTIL_VALUE_CAPACITY='+SIX_SLOT_POLICY,'MOTIL_VALUE_CONTINUOUS='+CONTINUOUS_POLICY].join('\n');
const headFor=i=>(i+1).toString(16).repeat(40);
function advance(ctx,result,i){
 const sha=headFor(i),body=(ctx.currentPR?.body??prBody)+'\nMOTIL_VALUE_TASK='+result.task.id+'\nMOTIL_VALUE_SLOT='+result.slot;
 const pr={number:900,state:'open',draft:true,base:{ref:'main'},head:{ref:plan.branch,sha},body};
 return {...ctx,now:new Date(ctx.now.getTime()+120000),currentPR:pr,open:[protectedPR,pr],history:{...blankHistory,[tasks[0].id]:[pr]},branches:{...blankBranches,[tasks[0].id]:true},
 commits:[...(ctx.commits??[]),{sha,parentSha:result.parentSha,taskId:result.task.id,files:result.task.paths}],ci:{sha,event:'pull_request',conclusion:'success',allReleaseChecksPassed:true},continuousAuthorization:auth(i+1,sha,900)};
}
test('late natural audit plus exact signed checkpoint can select all six even in one nominal slot; no legacy consumer may append',()=>{
 let ctx=initial;
 for(let i=0;i<6;i++){
  const r=chooseHourlyBlock(ctx);
  assert.equal(r.status,'execute',JSON.stringify(r));assert.equal(r.slot,night+'-step-'+(i+1));assert.equal(r.task.id,tasks[i].id);assert.equal(r.deadlineAt,'2026-12-29T05:15:00.000Z');
  ctx=advance(ctx,r,i);
  assert.equal(chooseHourlyBlock({...ctx,continuousAuthorization:undefined}).reason,'draft_changed');
 }
 assert.equal(chooseHourlyBlock(ctx).status,'no_action');
});
test('no alternate mode without owner decision, exact verified checkpoint, current head, task or unique receipt',()=>{
 for(const other of [{ownerApproved:false},{checkpointVerified:false},{policy:'other'},{expectedHead:headFor(0)},{taskId:'other'},{cursor:1},{prNumber:900},{runId:'999'},{manifestDigest:'x'},{expiresAt:'2026-12-29T02:22:00Z'}]){
  assert.equal(chooseHourlyBlock({...initial,continuousAuthorization:auth(0,base,null,other)}).reason,'continuous_authorization_or_checkpoint_invalid');
 }
 assert.equal(chooseHourlyBlock({...initial,capacityAuthorization:undefined}).reason,'capacity_authorization_invalid');
 assert.equal(chooseHourlyBlock({...initial,audit:{...audit,allTenChecksPassed:false}}).reason,'baseline_or_receipt_invalid');
 assert.equal(chooseHourlyBlock({...initial,now:new Date('2026-12-29T05:15:00Z')}).status,'no_action');
});
test('exact CI, PR ordinal and scope remain essential, ambiguous reserve stops, no replay',()=>{
 const r=chooseHourlyBlock(initial),ctx=advance(initial,r,0);
 assert.equal(chooseHourlyBlock({...ctx,ci:{...ctx.ci,sha:base}}).reason,'prior_ci_not_green');
 assert.equal(chooseHourlyBlock({...ctx,ci:{...ctx.ci,conclusion:'failure'}}).reason,'prior_ci_not_green');
 assert.equal(chooseHourlyBlock({...ctx,continuousAuthorization:auth(0,ctx.currentPR.head.sha,900)}).reason,'continuous_authorization_or_checkpoint_invalid');
 assert.equal(chooseHourlyBlock({...ctx,commits:[]}).reason,'reservation_not_committed');
 const altered={...ctx.currentPR,body:ctx.currentPR.body.replace('step-1','step-2')};
 assert.equal(chooseHourlyBlock({...ctx,currentPR:altered,open:[protectedPR,altered]}).reason,'continuous_checkpoint_mismatch');
 const noMarker={...ctx.currentPR,body:ctx.currentPR.body.replace('MOTIL_VALUE_CONTINUOUS='+CONTINUOUS_POLICY,'')};
 assert.equal(chooseHourlyBlock({...ctx,currentPR:noMarker,open:[protectedPR,noMarker]}).reason,'draft_changed');
 const early={...ctx,continuousAuthorization:auth(1,ctx.currentPR.head.sha,900,{expiresAt:'2026-12-29T02:25:00Z'})};
 assert.equal(chooseHourlyBlock(early).deadlineAt,'2026-12-29T02:25:00.000Z');
});
test('Monitor bridge uses the checkpoint identity and official guard result; no synthetic admission',()=>{
 const source={...initial,continuousAuthorization:undefined};
 const checkpoint={plan:{repo:'motil',sha:base,night,runId,planDigest:'sha256:'+digest,opensAt:Date.parse('2026-12-29T02:15:00Z'),deadline:Date.parse('2026-12-29T05:15:00Z'),expiresAt:Date.parse('2026-12-29T05:15:00Z'),tasks:tasks.map(t=>({id:t.id}))},cursor:0,headSha:base,prNumber:null,terminal:false,active:null};
 const verified={source,checkpoint,checkpointVerified:true,ownerAuthorization:{...capacity,policy:CONTINUOUS_POLICY}};
 const r=continuousOfficialNext(verified);
 assert.deepEqual(r.officialNext,{verified:true,action:'create',taskId:tasks[0].id,expectedHead:base,planDigest:'sha256:'+digest,night,sha:base,prNumber:null});
 assert.equal(continuousOfficialNext({...verified,checkpointVerified:false}).status,'no_action');
 assert.equal(continuousOfficialNext({...verified,checkpoint:{...checkpoint,plan:{...checkpoint.plan,planDigest:'sha256:'+'f'.repeat(64)}}}).status,'no_action');
 assert.equal(continuousOfficialNext({...verified,checkpoint:{...checkpoint,active:{taskId:'incorrect'}}}).status,'no_action');
 assert.equal(continuousOfficialNext({...verified,ownerAuthorization:{...verified.ownerAuthorization,ownerApproved:false}}).status,'no_action');
 assert.equal(continuousOfficialNext({...verified,source:{...source,audit:{...audit,reportUploaded:false}}}).status,'no_action');
});
