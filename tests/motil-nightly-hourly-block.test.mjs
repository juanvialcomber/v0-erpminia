import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {chooseHourlyBlock,chileSlot} from '../scripts/motil-nightly-hourly-block.mjs';

const rawManifest=readFileSync(new URL('../docs/motil-nightly-value-backlog.json',import.meta.url),'utf8');
const manifest=JSON.parse(rawManifest),tasks=manifest.tasks.slice(0,manifest.maxBlocksPerNight);
const base='a'.repeat(40),head='b'.repeat(40),head2='c'.repeat(40),head3='d'.repeat(40);
const night='2026-12-25',branch='codex/motil-value-'+tasks[0].id;
const plan={schemaVersion:1,repository:manifest.repository,status:'candidate',runId:'123',runAttempt:1,commit:base,night,maxBlocks:3,tasks,branch,manifestDigest:createHash('sha256').update(rawManifest).digest('hex')};
const audit={id:'123',attempt:1,sha:base,event:'schedule',night,conclusion:'success',reportUploaded:true,planUploaded:true,allTenChecksPassed:true};
const protectedPR={number:311,draft:true,base:{ref:'main'},head:{sha:manifest.protectedDraft.head}};
const blankHistory=Object.fromEntries(manifest.tasks.map(t=>[t.id,[]])),blankBranches=Object.fromEntries(manifest.tasks.map(t=>[t.id,false]));
const initial={rawManifest,plan,now:new Date('2026-12-26T02:15:00Z'),currentMain:base,audit,open:[protectedPR],history:blankHistory,branches:blankBranches,currentPR:null};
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
