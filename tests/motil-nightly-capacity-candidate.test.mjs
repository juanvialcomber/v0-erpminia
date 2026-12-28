import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {chooseValue,validateManifest,SIX_SLOT_POLICY} from '../scripts/motil-nightly-value-plan.mjs';
import {chooseHourlyBlock,chileSlot} from '../scripts/motil-nightly-hourly-block.mjs';
import {createReport,CHECKS} from '../scripts/motil-nightly-report.mjs';

const rawManifest=readFileSync(new URL('../docs/motil-nightly-value-backlog.json',import.meta.url),'utf8');
const manifest=JSON.parse(rawManifest);
const legacy=JSON.parse(readFileSync(new URL('../docs/motil-nightly-value-backlog-v1.archive.json',import.meta.url),'utf8'));
const candidate=JSON.parse(readFileSync(new URL('../docs/motil-nightly-value-backlog-v2.candidate.json',import.meta.url),'utf8'));
const night='2026-12-28',base='a'.repeat(40),run={sha:base,id:'123',attempt:1,event:'schedule',createdAt:'2026-12-29T00:17:00Z'};
const protect={number:311,draft:true,base:{ref:'main'},head:{sha:manifest.protectedDraft.head}};
const stamp='2026-12-29T00:20:00Z';
const report=createReport({GITHUB_REPOSITORY:manifest.repository,GITHUB_SHA:base,GITHUB_RUN_ID:run.id,GITHUB_RUN_ATTEMPT:'1',GITHUB_EVENT_NAME:'schedule',...Object.fromEntries(CHECKS.map(([,k])=>[k,'success']))},new Date(stamp));
const done=manifest.daytimeCompleted[0];
const priorNight={state:'closed',merged:true,created_at:'2026-12-28T02:18:00Z',body:manifest.tasks.slice(0,2).map(t=>'MOTIL_VALUE_TASK='+t.id).join('\n')};
const reader={main:async()=>base,open:async()=>[protect],history:async branch=>branch.endsWith(manifest.tasks[0].id)?[priorNight]:[],branch:async()=>false,
  pull:async()=>({number:done.pr,state:'closed',merged:true,merged_at:'2026-12-28T10:00:00Z',merge_commit_sha:done.mergeSha,base:{ref:'main',repo:{full_name:manifest.repository}},head:{ref:done.branch,repo:{full_name:manifest.repository}}}),contains:async()=>true};
const shaFor=i=>(i+1).toString(16).repeat(40);
const starts=['02:15','02:45','03:15','03:45','04:15','04:45'];
const labels=['23','23-45','00','00-45','01','01-45'];

test('legacy fixture remains three slots, promoted manifest preserves nine candidate scopes and six disjoint selections',async()=>{
 assert.equal(legacy.maxBlocksPerNight,3);assert.equal(legacy.capacityPolicy,undefined);
 assert.deepEqual(manifest.tasks,candidate.tasks);assert.deepEqual(manifest.daytimeCompleted,candidate.daytimeCompleted);assert.equal(manifest.capacityPolicy,candidate.capacityPolicy);
 assert.equal(manifest.tasks.length,12);assert.equal(manifest.maxBlocksPerNight,6);
 assert.equal(new Set(manifest.tasks.flatMap(t=>t.paths)).size,manifest.tasks.flatMap(t=>t.paths).length);
 assert.throws(()=>validateManifest({...legacy,maxBlocksPerNight:6}));
 assert.throws(()=>validateManifest({...manifest,capacityPolicy:'arbitrary'}));
 const p=await chooseValue({manifest,report,run,now:new Date('2026-12-29T00:21:00Z'),read:reader});
 assert.equal(p.status,'candidate');assert.equal(p.capacityPolicy,SIX_SLOT_POLICY);
 assert.deepEqual(p.tasks.map(t=>t.id),manifest.tasks.slice(3,9).map(t=>t.id));
});

test('six half-hour slots: strict same-night clock, no early or late admission and no alteration of legacy turns',()=>{
 assert.equal(chileSlot(new Date('2026-12-29T02:14:59Z'),{capacityPolicy:SIX_SLOT_POLICY}),null);
 for(const [i,time] of starts.entries()){
  const slot=chileSlot(new Date('2026-12-29T'+time+':00Z'),{capacityPolicy:SIX_SLOT_POLICY});
  assert.equal(slot.slot,night+'-'+labels[i]);
  assert.equal(Date.parse(slot.deadlineAt)-Date.parse('2026-12-29T'+time+':00Z'),1800000);
 }
 assert.equal(chileSlot(new Date('2026-12-29T05:15:00Z'),{capacityPolicy:SIX_SLOT_POLICY}),null);
 assert.equal(chileSlot(new Date('2026-12-29T02:45:00Z')).slot,night+'-23');
});

test('six independently certified commits on one draft; cap, exact approval, duplicate and failing CI guarded',async()=>{
 const chosen=await chooseValue({manifest,report,run,now:new Date('2026-12-29T00:21:00Z'),read:reader});
 const plan={...chosen,schemaVersion:1,repository:manifest.repository,commit:base,runId:run.id,runAttempt:1,generatedAt:'2026-12-29T00:21:00Z',manifestDigest:createHash('sha256').update(rawManifest).digest('hex')};
 const audit={id:run.id,sha:base,attempt:1,event:'schedule',night,createdAt:run.createdAt,reportGeneratedAt:stamp,conclusion:'success',reportUploaded:true,planUploaded:true,allTenChecksPassed:true};
 const capacityAuthorization={ownerApproved:true,night,runId:run.id,baseSha:base,manifestDigest:plan.manifestDigest,expiresAt:'2026-12-29T05:15:00Z'};
 const blank=Object.fromEntries(manifest.tasks.map(t=>[t.id,[]])),branches=Object.fromEntries(manifest.tasks.map(t=>[t.id,false]));
 const ctx={rawManifest,plan,audit,currentMain:base,now:new Date('2026-12-29T02:15:00Z'),auditInventoryComplete:true,auditRuns:[{id:run.id,sha:base,attempt:1,event:'schedule',createdAt:run.createdAt,status:'completed',conclusion:'success',candidate:true}],capacityAuthorization,open:[protect],history:blank,branches,currentPR:null};
 for(const bad of [undefined,{...capacityAuthorization,ownerApproved:false},{...capacityAuthorization,baseSha:'b'.repeat(40)},{...capacityAuthorization,expiresAt:'2026-12-29T02:15:00Z'}])assert.equal(chooseHourlyBlock({...ctx,capacityAuthorization:bad}).reason,'capacity_authorization_invalid');
 assert.equal(chooseHourlyBlock({...ctx,plan:{...plan,capacityPolicy:undefined}}).reason,'baseline_or_receipt_invalid');
 let state=ctx;const commits=[];let body=['MOTIL_VALUE_RUN='+plan.runId,'MOTIL_VALUE_NIGHT='+night,'MOTIL_VALUE_BASE='+base,'MOTIL_VALUE_CAPACITY='+SIX_SLOT_POLICY].join('\n');
 for(const [i,start] of starts.entries()){
  state={...state,now:new Date('2026-12-29T'+start+':00Z')};
  if(i){
   assert.equal(chooseHourlyBlock({...state,ci:{...state.ci,allReleaseChecksPassed:false}}).reason,'prior_ci_not_green');
   assert.equal(chooseHourlyBlock({...state,currentPR:{...state.currentPR,body:state.currentPR.body.replace('MOTIL_VALUE_CAPACITY='+SIX_SLOT_POLICY,'')}}).reason,'draft_changed');
  }
  const s=chooseHourlyBlock(state);
  assert.equal(s.capacityPolicy,SIX_SLOT_POLICY);
  assert.deepEqual([s.status,s.kind,s.slot,s.parentSha,s.task.id],['execute',i?'append':'create',night+'-'+labels[i],i?shaFor(i-1):base,plan.tasks[i].id]);
  body+='\nMOTIL_VALUE_TASK='+s.task.id+'\nMOTIL_VALUE_SLOT='+s.slot;
  const sha=shaFor(i);commits.push({sha,parentSha:s.parentSha,taskId:s.task.id,files:s.task.paths});
  const pr={number:900,state:'open',draft:true,base:{ref:'main'},head:{ref:plan.branch,sha},body};
  state={...state,currentPR:pr,open:[protect,pr],history:{...blank,[plan.tasks[0].id]:[pr]},branches:{...branches,[plan.tasks[0].id]:true},commits:[...commits],ci:{sha,event:'pull_request',conclusion:'success',allReleaseChecksPassed:true}};
  assert.equal(chooseHourlyBlock(state).reason,'slot_used');
 }
 assert.equal(chooseHourlyBlock({...state,now:new Date('2026-12-29T05:15:00Z')}).status,'no_action');
 assert.equal(chooseHourlyBlock({...state,now:new Date('2026-12-29T06:00:00Z'),recoveryAuthorization:{...capacityAuthorization,expiresAt:'2026-12-29T07:00:00Z'}}).status,'no_action');
});
