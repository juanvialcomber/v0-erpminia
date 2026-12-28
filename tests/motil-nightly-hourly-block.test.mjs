import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {chooseHourlyBlock,chileSlot} from '../scripts/motil-nightly-hourly-block.mjs';

const liveManifest=readFileSync(new URL('../docs/motil-nightly-value-backlog-v1.archive.json',import.meta.url),'utf8');
// Historical 3-slot suite, before the separately delivered daytime task.
const historical=JSON.parse(liveManifest);
delete historical.daytimeCompleted;
const rawManifest=JSON.stringify(historical);
const manifest=JSON.parse(rawManifest),tasks=manifest.tasks.slice(0,manifest.maxBlocksPerNight);
const base='a'.repeat(40),head='b'.repeat(40),head2='c'.repeat(40),head3='d'.repeat(40);
const night='2026-12-25',branch='codex/motil-value-'+tasks[0].id;
const plan={schemaVersion:1,repository:manifest.repository,status:'candidate',runId:'123',runAttempt:1,generatedAt:'2026-12-26T00:26:00Z',commit:base,night,maxBlocks:3,tasks,branch,manifestDigest:createHash('sha256').update(rawManifest).digest('hex')};
const audit={id:'123',attempt:1,sha:base,event:'schedule',night,createdAt:'2026-12-26T00:17:00Z',reportGeneratedAt:'2026-12-26T00:25:00Z',conclusion:'success',reportUploaded:true,planUploaded:true,allTenChecksPassed:true};
const runSummary=(a,overrides={})=>({id:a.id,attempt:a.attempt,sha:a.sha,event:a.event,createdAt:a.createdAt,status:'completed',conclusion:'success',candidate:true,...overrides});
const protectedPR={number:311,draft:true,base:{ref:'main'},head:{sha:manifest.protectedDraft.head}};
const blankHistory=Object.fromEntries(manifest.tasks.map(t=>[t.id,[]])),blankBranches=Object.fromEntries(manifest.tasks.map(t=>[t.id,false]));
const initial={rawManifest,plan,auditInventoryComplete:true,auditRuns:[runSummary(audit)],now:new Date('2026-12-26T02:15:00Z'),currentMain:base,audit,open:[protectedPR],history:blankHistory,branches:blankBranches,currentPR:null};
const body=['MOTIL_VALUE_RUN=123','MOTIL_VALUE_NIGHT='+night,'MOTIL_VALUE_BASE='+base,'MOTIL_VALUE_TASK='+tasks[0].id,'MOTIL_VALUE_SLOT='+night+'-23'].join('\n');
const pr={number:900,state:'open',draft:true,base:{ref:'main'},head:{ref:branch,sha:head},body};
const commit={sha:head,parentSha:base,taskId:tasks[0].id,files:tasks[0].paths};
const ci={sha:head,event:'pull_request',conclusion:'success',allReleaseChecksPassed:true};
const continued={...initial,now:new Date('2026-12-26T03:15:00Z'),open:[protectedPR,pr],history:{...blankHistory,[tasks[0].id]:[pr]},branches:{...blankBranches,[tasks[0].id]:true},currentPR:pr,commits:[commit],ci};

test('accelerated end-to-end selection: first block creates one draft, second and third append after green CI, then stop',()=>{
  const a=chooseHourlyBlock(initial);
  assert.deepEqual([a.status,a.kind,a.branch,a.parentSha,a.task.id],['execute','create',branch,base,tasks[0].id]);
  const b=chooseHourlyBlock(continued);
  assert.deepEqual([b.status,b.kind,b.branch,b.parentSha,b.task.id],['execute','append',branch,head,tasks[1].id]);
  const finished={...pr,body:body+'\nMOTIL_VALUE_TASK='+tasks[1].id+'\nMOTIL_VALUE_SLOT='+night+'-00',head:{ref:branch,sha:head2}};
  const last={...continued,now:new Date('2026-12-26T04:15:00Z'),currentPR:finished,open:[protectedPR,finished],commits:[commit,{sha:head2,parentSha:head,taskId:tasks[1].id,files:tasks[1].paths}],ci:{...ci,sha:head2}};
  assert.equal(chooseHourlyBlock({...last,ci:{...ci,sha:head}}).reason,'prior_ci_not_green');
  assert.equal(chooseHourlyBlock({...last,plan:{...plan,tasks:tasks.slice(0,2)}}).reason,'plan_complete');
  const c=chooseHourlyBlock(last);
  assert.deepEqual([c.status,c.kind,c.branch,c.parentSha,c.task.id],['execute','append',branch,head2,tasks[2].id]);
  const all={...finished,body:finished.body+'\nMOTIL_VALUE_TASK='+tasks[2].id+'\nMOTIL_VALUE_SLOT='+night+'-01',head:{ref:branch,sha:head3}};
  const closed={...last,currentPR:all,open:[protectedPR,all],commits:[...last.commits,{sha:head3,parentSha:head2,taskId:tasks[2].id,files:tasks[2].paths}],ci:{...ci,sha:head3}};
  assert.equal(chooseHourlyBlock(closed).reason,'slot_used');
  assert.equal(chooseHourlyBlock({...closed,now:new Date('2026-12-26T05:15:00Z')}).reason,'baseline_or_receipt_invalid');
});
test('local time keeps the same night through the last authorized block',()=>{
  assert.equal(chileSlot(initial.now).slot,night+'-23');
  assert.equal(chileSlot(continued.now).slot,night+'-00');
  assert.equal(chileSlot(new Date('2026-12-26T04:15:00Z')).slot,night+'-01');
  assert.equal(chileSlot(new Date('2026-12-26T05:15:00Z')),null);
});
test('a repeated slot, missing or failed exact previous CI and a changed commit never advances',()=>{
  assert.equal(chooseHourlyBlock({...continued,now:initial.now}).reason,'slot_used');
  for(const bad of [undefined,{...ci,sha:base},{...ci,conclusion:'failure'},{...ci,allReleaseChecksPassed:false},{...ci,event:'push'}])
    assert.equal(chooseHourlyBlock({...continued,ci:bad}).reason,'prior_ci_not_green');
  assert.equal(chooseHourlyBlock({...continued,commits:[{...commit,parentSha:head2}]}).reason,'commit_chain_invalid');
  assert.equal(chooseHourlyBlock({...continued,commits:[{...commit,files:['app/api/prod/route.ts']}]}).reason,'commit_scope_invalid');
});
test('reservation without commit, review acceptance, stale main, unrelated PR or incorrect receipt stops',()=>{
  assert.equal(chooseHourlyBlock({...continued,commits:[]}).reason,'reservation_not_committed');
  for(const next of [{...pr,draft:false},{...pr,state:'closed'},{...pr,body:body.replace('123','999')}])
    assert.equal(chooseHourlyBlock({...continued,currentPR:next,open:[protectedPR,next]}).reason,'draft_changed');
  assert.equal(chooseHourlyBlock({...continued,currentMain:head2}).reason,'baseline_or_receipt_invalid');
  assert.equal(chooseHourlyBlock({...initial,open:[protectedPR,{number:999,draft:true}]}).reason,'review_pending');
  assert.equal(chooseHourlyBlock({...initial,audit:{...audit,planUploaded:false}}).reason,'baseline_or_receipt_invalid');
  assert.equal(chooseHourlyBlock({...initial,plan:{...plan,tasks:[{...tasks[0],paths:['app/api/unsafe/route.ts']}]}}).reason,'plan_invalid');
});
test('crash after reserving second block but before push must not report completion',()=>{
  const reserved={...pr,body:body+'\nMOTIL_VALUE_TASK='+tasks[1].id+'\nMOTIL_VALUE_SLOT='+night+'-00'};
  const result=chooseHourlyBlock({...continued,now:new Date('2026-12-26T04:15:00Z'),currentPR:reserved,open:[protectedPR,reserved]});
  assert.equal(result.reason,'reservation_not_committed');
});
test('a closed PR from this night and an orphan branch cannot be replaced',()=>{
  const closed={...pr,state:'closed',created_at:'2026-12-26T02:30:00Z'};
  assert.equal(chooseHourlyBlock({...initial,history:{...blankHistory,[tasks[0].id]:[closed]}}).reason,'night_already_closed');
  assert.equal(chooseHourlyBlock({...initial,branches:{...blankBranches,[tasks[0].id]:true}}).reason,'orphan_branch');
});


test('each scheduled block is exactly :15 to :15 with no overlap or early start',()=>{
 for(const [time,expected] of [['02:14:59',null],['02:15:00','23'],['03:14:59','23'],['03:15:00','00'],['04:14:59','00'],['04:15:00','01'],['05:14:59','01'],['05:15:00',null]]){
  const slot=chileSlot(new Date('2026-12-26T'+time+'Z'));
  assert.equal(slot?.slot??null,expected===null?null:night+'-'+expected);
 }
 assert.equal(chileSlot(new Date('invalid')),null);
 assert.equal(chileSlot(new Date('2027-07-02T03:14:59Z')),null);
 assert.equal(chileSlot(new Date('2027-07-02T03:15:00Z')).slot,'2027-07-01-23');
 assert.equal(chileSlot(new Date('2027-07-02T06:14:59Z')).slot,'2027-07-01-01');
 assert.equal(chileSlot(new Date('2027-07-02T06:15:00Z')),null);
});
test('the 14 minutes before the next cut cannot reserve the following task',()=>{
 assert.equal(chooseHourlyBlock({...continued,now:new Date('2026-12-26T03:14:59Z')}).reason,'slot_used');
 assert.equal(chooseHourlyBlock({...initial,now:new Date('2026-12-26T02:14:59Z')}).reason,'baseline_or_receipt_invalid');
 assert.equal(chooseHourlyBlock({...initial,now:new Date('2026-12-26T05:14:59Z')}).slot,night+'-01');
});

const latePlan={...plan,generatedAt:'2026-12-26T05:50:00Z'};
const lateAudit={...audit,createdAt:'2026-12-26T05:46:17Z',reportGeneratedAt:'2026-12-26T05:49:28Z'};
const recoveryAuthorization={ownerApproved:true,night,runId:plan.runId,baseSha:base,manifestDigest:plan.manifestDigest,expiresAt:'2026-12-26T07:00:00Z'};
const late={...initial,plan:latePlan,audit:lateAudit,auditRuns:[runSummary(lateAudit)],now:new Date('2026-12-26T06:00:00Z'),recoveryAuthorization};
test('actual late receipt admits a new recovery slot only with exact approved scope and no backdated slot',()=>{
  assert.equal(chooseHourlyBlock({...late,recoveryAuthorization:undefined}).reason,'baseline_or_receipt_invalid');
  const r=chooseHourlyBlock(late);
  assert.deepEqual([r.status,r.kind,r.slot,r.recovery,r.deadlineAt],['execute','create',night+'-03',true,'2026-12-26T07:00:00.000Z']);
  for(const patch of [{ownerApproved:false},{baseSha:head},{night:'2026-12-24'},{runId:'124'},{manifestDigest:'bad'},{expiresAt:'2026-12-26T06:00:00Z'},{expiresAt:'2026-12-26T07:00:01Z'}])
    assert.equal(chooseHourlyBlock({...late,recoveryAuthorization:{...recoveryAuthorization,...patch}}).status,'no_action');
  for(const patch of [{attempt:2},{event:'workflow_dispatch'},{allTenChecksPassed:false},{planUploaded:false},{reportGeneratedAt:null},{reportGeneratedAt:'2026-12-26T06:01:00Z'},{reportGeneratedAt:'2026-12-26T05:45:00Z'},{createdAt:'2026-12-25T05:46:17Z'}])
    assert.equal(chooseHourlyBlock({...late,audit:{...lateAudit,...patch}}).status,'no_action');
  assert.equal(chooseHourlyBlock({...late,now:new Date('2026-12-26T07:00:00Z')}).status,'no_action');
  // Report freshness applies independently of the 04:00 local cutoff.
  const stale={...late,audit:{...lateAudit,createdAt:'2026-12-26T00:17:00Z',reportGeneratedAt:'2026-12-26T00:20:00Z'},plan:{...latePlan,generatedAt:'2026-12-26T00:21:00Z'}};
  assert.equal(chooseHourlyBlock(stale).reason,'recovery_authorization_or_receipt_invalid');
});
test('single recovery slot preserves one draft, previous exact CI and no duplicate reservation',()=>{
  const cont={...late,open:[protectedPR,pr],history:{...blankHistory,[tasks[0].id]:[pr]},branches:{...blankBranches,[tasks[0].id]:true},currentPR:pr,commits:[commit],ci};
  const r=chooseHourlyBlock(cont);
  assert.deepEqual([r.status,r.kind,r.slot,r.parentSha,r.deadlineAt],['execute','append',night+'-03',head,'2026-12-26T07:00:00.000Z']);
  assert.equal(chooseHourlyBlock({...cont,ci:{...ci,allReleaseChecksPassed:false}}).reason,'prior_ci_not_green');
  assert.equal(chooseHourlyBlock({...cont,commits:[]}).reason,'reservation_not_committed');
  const recoveryPR={...pr,body:body+'\nMOTIL_VALUE_TASK='+tasks[1].id+'\nMOTIL_VALUE_SLOT='+night+'-03',head:{ref:branch,sha:head2}};
  assert.equal(chooseHourlyBlock({...cont,currentPR:recoveryPR,open:[protectedPR,recoveryPR],commits:[commit,{sha:head2,parentSha:head,taskId:tasks[1].id,files:tasks[1].paths}],ci:{...ci,sha:head2}}).reason,'slot_used');
  assert.equal(chooseHourlyBlock({...late,branches:{...blankBranches,[tasks[0].id]:true}}).reason,'orphan_branch');
});
test('normal slots unchanged and single recovery slot closes before PP window (including winter)',()=>{
  const t=(s)=>new Date('2026-12-26T'+s+'Z');
  assert.equal(chileSlot(t('05:15:00')),null);
  assert.equal(chileSlot(t('05:59:59'),{includeRecovery:true}),null);
  assert.equal(chileSlot(t('06:00:00'),{includeRecovery:true}).slot,night+'-03');
  assert.equal(chileSlot(t('06:15:00'),{includeRecovery:true}).slot,night+'-03');
  assert.equal(chileSlot(t('07:00:00'),{includeRecovery:true}),null);
  assert.equal(chileSlot(new Date('2027-07-02T07:00:00Z'),{includeRecovery:true}).slot,'2027-07-01-03');
  assert.equal(chileSlot(new Date('2027-07-02T08:00:00Z'),{includeRecovery:true}),null);
});

test('three normal blocks consume entire nightly capacity; recovery never creates a fourth',()=>{
 const all={...pr,head:{ref:branch,sha:head3},body:body+'\nMOTIL_VALUE_TASK='+tasks[1].id+'\nMOTIL_VALUE_SLOT='+night+'-00\nMOTIL_VALUE_TASK='+tasks[2].id+'\nMOTIL_VALUE_SLOT='+night+'-01'};
 const ctx={...late,currentPR:all,open:[protectedPR,all],history:{...blankHistory,[tasks[0].id]:[all]},branches:{...blankBranches,[tasks[0].id]:true},commits:[commit,{sha:head2,parentSha:head,taskId:tasks[1].id,files:tasks[1].paths},{sha:head3,parentSha:head2,taskId:tasks[2].id,files:tasks[2].paths}],ci:{...ci,sha:head3}};
 assert.equal(chooseHourlyBlock(ctx).reason,'plan_complete');
});

const manualPlan={...plan,runId:'456',generatedAt:'2026-12-26T01:55:00Z',manualRecovery:{night,actor:'juanvialcomber'}};
const manualAudit={...audit,id:'456',event:'workflow_dispatch',actor:'juanvialcomber',triggeringActor:'juanvialcomber',
  manualRecoveryNight:night,createdAt:'2026-12-26T01:46:00Z',reportGeneratedAt:'2026-12-26T01:54:00Z'};
const manualAuthorization={ownerApproved:true,night,runId:manualPlan.runId,baseSha:base,manifestDigest:plan.manifestDigest,expiresAt:'2026-12-26T07:00:00Z'};
const manual={...initial,audit:manualAudit,plan:manualPlan,manualAuthorization,auditRuns:[runSummary(manualAudit)]};
test('explicit first-attempt owner manual fallback is admitted in a real normal slot, bounded by report age and slot deadline',()=>{
 const result=chooseHourlyBlock(manual);
 assert.deepEqual([result.status,result.kind,result.slot,result.runId,result.manualRecovery,result.deadlineAt],
  ['execute','create',night+'-23','456',true,'2026-12-26T03:15:00.000Z']);
 for(const auth of [undefined,{...manualAuthorization,ownerApproved:false},{...manualAuthorization,night:'2026-12-24'},
  {...manualAuthorization,runId:'789'},{...manualAuthorization,baseSha:head},{...manualAuthorization,manifestDigest:'bad'},
  {...manualAuthorization,expiresAt:'2026-12-26T07:00:01Z'},{...manualAuthorization,expiresAt:'2026-12-26T02:15:00Z'}]){
   assert.equal(chooseHourlyBlock({...manual,manualAuthorization:auth}).reason,'manual_authorization_or_receipt_invalid');
 }
 for(const audit of [{...manualAudit,actor:'someone-else'},{...manualAudit,triggeringActor:'other'},
  {...manualAudit,manualRecoveryNight:'2026-12-24'},{...manualAudit,reportGeneratedAt:'2026-12-26T01:45:00Z'},
  {...manualAudit,attempt:2},{...manualAudit,planUploaded:false},{...manualAudit,allTenChecksPassed:false}]){
   assert.equal(chooseHourlyBlock({...manual,audit}).status,'no_action');
 }
 assert.equal(chooseHourlyBlock({...manual,plan:{...manualPlan,manualRecovery:undefined}}).status,'no_action');
  const narrow={...manual,manualAuthorization:{...manualAuthorization,expiresAt:'2026-12-26T03:24:00Z'}};
 assert.equal(chooseHourlyBlock({...narrow,now:new Date('2026-12-26T03:24:00Z')}).status,'no_action');
 assert.equal(chooseHourlyBlock({...narrow,now:new Date('2026-12-26T03:23:59Z')}).deadlineAt,'2026-12-26T03:24:00.000Z');
 assert.equal(chooseHourlyBlock({...manual,now:new Date('2026-12-26T04:15:00Z')}).deadlineAt,'2026-12-26T05:15:00.000Z');
 assert.equal(chooseHourlyBlock({...manual,currentMain:head}).status,'no_action');
});
test('no manual authorization by green ordinary diagnosis, no generic or wrong-night manual admission',()=>{
 const diag={...manualAudit,manualRecoveryNight:undefined};
 assert.equal(chooseHourlyBlock({...manual,audit:diag,plan:{...manualPlan,manualRecovery:undefined}}).status,'no_action');
 assert.equal(chooseHourlyBlock({...initial,plan:{...plan,manualRecovery:manualPlan.manualRecovery}}).status,'no_action');
});
test('complete night inventory resolves two lanes deterministically before any reservation, or stops for unknown evidence',()=>{
 const laterNatural={...audit,createdAt:'2026-12-26T02:00:00Z',reportGeneratedAt:'2026-12-26T02:05:00Z'};
 const both=[runSummary(laterNatural),runSummary(manualAudit)];
 assert.equal(chooseHourlyBlock({...manual,auditRuns:both}).status,'execute');
 assert.equal(chooseHourlyBlock({...initial,audit:laterNatural,plan:{...plan,generatedAt:'2026-12-26T02:06:00Z'},auditRuns:both}).reason,'different_audit_selected');
 const earlier=[runSummary(audit),runSummary(manualAudit)];
 assert.equal(chooseHourlyBlock({...manual,auditRuns:earlier}).reason,'different_audit_selected');
 assert.equal(chooseHourlyBlock({...manual,auditInventoryComplete:false}).reason,'audit_inventory_incomplete');
 assert.equal(chooseHourlyBlock({...manual,auditRuns:[runSummary(audit,{candidate:null,status:'in_progress',conclusion:null}),runSummary(manualAudit)]}).reason,'earlier_audit_unresolved');
 const diagnostic=runSummary({...manualAudit,id:'455',createdAt:'2026-12-26T01:40:00Z'},{candidate:false});
 assert.equal(chooseHourlyBlock({...manual,auditRuns:[diagnostic,runSummary(manualAudit)]}).status,'execute');
 for(const bad of [[runSummary(manualAudit),runSummary(manualAudit)], [runSummary(manualAudit,{attempt:2})],
  [runSummary(manualAudit,{createdAt:'2026-12-25T01:46:00Z'})], [runSummary(manualAudit,{status:'in_progress'})]]){
  assert.equal(chooseHourlyBlock({...manual,auditRuns:bad}).reason,'audit_inventory_invalid');
 }
});
test('natural arrival after manual claim cannot replace or append across receipt IDs, but original manual draft can continue',()=>{
 const manualPR={...pr,created_at:'2026-12-26T02:20:00Z',body:body.replace('MOTIL_VALUE_RUN=123','MOTIL_VALUE_RUN=456')};
 const both=[runSummary(manualAudit),runSummary(audit,{createdAt:'2026-12-26T02:30:00Z'})];
 const ctx={...continued,...manual,now:new Date('2026-12-26T03:15:00Z'),auditRuns:both,currentPR:manualPR,
  open:[protectedPR,manualPR],history:{...blankHistory,[tasks[0].id]:[manualPR]},branches:{...blankBranches,[tasks[0].id]:true},commits:[commit],ci};
 assert.deepEqual([chooseHourlyBlock(ctx).kind,chooseHourlyBlock(ctx).task.id],['append',tasks[1].id]);
 assert.equal(chooseHourlyBlock({...ctx,plan:{...plan,generatedAt:'2026-12-26T02:36:00Z'},audit:{...audit,createdAt:'2026-12-26T02:30:00Z',reportGeneratedAt:'2026-12-26T02:35:00Z'}}).reason,'draft_changed');
 assert.equal(chooseHourlyBlock({...ctx,commits:[]}).reason,'reservation_not_committed');
 assert.equal(chooseHourlyBlock({...ctx,ci:{...ci,conclusion:'failure'}}).reason,'prior_ci_not_green');
 assert.equal(chooseHourlyBlock({...initial,history:{...blankHistory,[tasks[0].id]:[{...manualPR,state:'closed'}]},auditRuns:[runSummary(audit)]}).reason,'night_already_closed');
});
test('manual receipt does not itself extend execution to the authorized 03:00 recovery window',()=>{
 const lateManualPlan={...manualPlan,generatedAt:'2026-12-26T05:50:00Z'};
 const lateManualAudit={...manualAudit,createdAt:'2026-12-26T05:46:00Z',reportGeneratedAt:'2026-12-26T05:49:00Z'};
 const ctx={...manual,plan:lateManualPlan,audit:lateManualAudit,auditRuns:[runSummary(lateManualAudit)],now:new Date('2026-12-26T06:00:00Z')};
 assert.equal(chooseHourlyBlock(ctx).status,'no_action');
 const result=chooseHourlyBlock({...ctx,recoveryAuthorization:manualAuthorization});
 assert.deepEqual([result.status,result.slot,result.deadlineAt,result.manualRecovery,result.recovery],
  ['execute',night+'-03','2026-12-26T07:00:00.000Z',true,true]);
});

test('current manifest rejects a plan that tries to repeat the delivered daytime Minas task',()=>{
 assert.equal(chooseHourlyBlock({...initial,rawManifest:liveManifest,plan:{...plan,manifestDigest:createHash('sha256').update(liveManifest).digest('hex')}}).reason,'task_already_retired');
});


test('natural receipt covers third slot but never expires later than five hours or the slot',()=>{
 const early={...audit,reportGeneratedAt:'2026-12-26T00:18:00Z'};
 const ctx={...initial,audit:early,plan:{...plan,generatedAt:'2026-12-26T00:19:00Z'},auditRuns:[runSummary(early)]};
 assert.equal(chooseHourlyBlock({...ctx,now:new Date('2026-12-26T04:15:00Z')}).deadlineAt,'2026-12-26T05:15:00.000Z');
 assert.equal(chooseHourlyBlock({...ctx,now:new Date('2026-12-26T05:14:59Z')}).status,'execute');
 for(const invalid of [null,'2026-12-26T00:16:00Z','2026-12-26T03:00:00Z'])
   assert.equal(chooseHourlyBlock({...ctx,audit:{...early,reportGeneratedAt:invalid}}).status,'no_action');
 const aged={...ctx,now:new Date('2026-12-26T06:00:00Z'),recoveryAuthorization};
 assert.equal(chooseHourlyBlock(aged).status,'no_action');
});
