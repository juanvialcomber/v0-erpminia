import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createReport,CHECKS} from '../scripts/motil-nightly-report.mjs';
import {chooseValue,greenNight,validateManifest,auditNight,manualRecoveryRun} from '../scripts/motil-nightly-value-plan.mjs';

const currentManifest=JSON.parse(readFileSync(new URL('../docs/motil-nightly-value-backlog-v1.archive.json',import.meta.url),'utf8'));
// Historical tests retain the pre-recovery manifest; current retired scope has its own exact evidence tests.
const {daytimeCompleted,...manifest}=currentManifest;
const sha='a'.repeat(40);
const now=new Date('2026-12-26T02:04:00Z'); // 23:04 Chile
const run={sha,id:'123',attempt:1,event:'schedule',createdAt:'2026-12-26T00:17:00Z'};
const report=createReport({GITHUB_REPOSITORY:manifest.repository,GITHUB_SHA:sha,GITHUB_RUN_ID:run.id,GITHUB_RUN_ATTEMPT:'1',GITHUB_EVENT_NAME:'schedule',...Object.fromEntries(CHECKS.map(([,k])=>[k,'success']))},new Date('2026-12-26T01:30:00Z'));
const protectedPR={number:311,draft:true,base:{ref:'main'},head:{sha:manifest.protectedDraft.head}};
const reader=overrides=>({main:async()=>sha,open:async()=>[protectedPR],history:async()=>[],branch:async()=>false,...overrides});
const choose=(overrides={})=>chooseValue({manifest,report,run,now,read:reader({}),...overrides});
test('selects highest priority real feature, not the protected maintenance draft',async()=>{
  const p=await choose();
  assert.equal(p.status,'candidate');assert.equal(p.tasks[0].id,manifest.tasks[0].id);
  assert.equal(p.night,'2026-12-25');assert.equal(p.branch,'codex/motil-value-'+p.tasks[0].id);
  assert.deepEqual(p.tasks.map(t=>t.id),manifest.tasks.slice(0,3).map(t=>t.id));assert.equal(p.maxBlocks,3);assert.equal(p.tasks.length,3);
});
test('never dispatches on manually triggered, retried, incomplete, failed or mismatched receipts',async()=>{
  for(const [r,s] of [[{...report,trigger:'workflow_dispatch'},run],[report,{...run,attempt:2}],[{...report,outcome:'failed'},run],[{...report,steps:report.steps.slice(1)},run],[{...report,commit:'b'.repeat(40)},run],[{...report,runId:'999'},run],[{...report,counts:{passed:10,failed:0,incomplete:1}},run],[{...report,firstFailure:{id:'build'}},run]]){
    assert.equal((await choose({report:r,run:s})).reason,'invalid_or_incomplete_night');
  }
});
test('Chile midnight and daylight saving cutoff are handled by the local timezone',()=>{
  assert.equal(greenNight(report,run,now),true);
  assert.equal(greenNight(report,run,new Date('2026-12-26T03:00:00Z')),true);
  assert.equal(greenNight(report,run,new Date('2026-12-26T06:29:59.999Z')),true);
  assert.equal(greenNight(report,run,new Date('2026-12-26T06:30:00Z')),false);
  assert.equal(greenNight(report,run,new Date('2026-12-26T01:29:59Z')),false);
  const winter={...report,generatedAt:'2026-07-26T02:30:00Z'};
  assert.equal(greenNight(winter,{...run,createdAt:'2026-07-26T00:17:00Z'},new Date('2026-07-26T03:00:00Z')),true);
  assert.equal(greenNight({...report,generatedAt:'2026-12-26T00:16:59Z'},run,now),false);
});
test('blocks stale base, any additional open PR, changed or ready #311 and truncated inventory',async()=>{
  for(const read of [
    reader({main:async()=> 'b'.repeat(40)}),reader({open:async()=>[protectedPR,{number:900,draft:true}]}),
    reader({open:async()=>[{...protectedPR,draft:false}]}),reader({open:async()=>[{...protectedPR,head:{sha:'b'.repeat(40)}}]}),
    reader({open:async()=>Array(100).fill(protectedPR)}),
  ])assert.equal((await choose({read})).status,'no_action');
});
test('all-state history retires a task even if it was closed without merge',async()=>{
  for(const merged of [true,false]){
    const p=await choose({read:reader({history:async branch=>branch.endsWith(manifest.tasks[0].id)?[{state:'closed',merged,created_at:'2026-12-23T12:00:00Z'}]:[]})});
    assert.equal(p.tasks[0].id,manifest.tasks[1].id);
  }
});

test('a second scheduled event cannot propose another task after a same-night PR',async()=>{
  const r=await choose({read:reader({history:async branch=>branch.endsWith(manifest.tasks[1].id)?[{state:'closed',created_at:'2026-12-26T01:40:00Z'}]:[]})});
  assert.equal(r.reason,'already_proposed_tonight');
});
test('a prior bundle retires all explicitly reserved tasks, even from one branch',async()=>{
  const older={state:'closed',created_at:'2026-12-23T12:00:00Z',body:manifest.tasks.slice(1).map(t=>'MOTIL_VALUE_TASK='+t.id).join('\n')};
  const p=await choose({read:reader({history:async branch=>branch.endsWith(manifest.tasks[0].id)?[older]:[]})});
  assert.equal(p.reason,'backlog_exhausted');
});
test('the reviewed manifest keeps six disjoint scopes and the next night selects the three unreserved tasks',async()=>{
  assert.equal(manifest.tasks.length,6);
  assert.equal(new Set(manifest.tasks.flatMap(t=>t.paths)).size,manifest.tasks.flatMap(t=>t.paths).length);
  const prior=manifest.tasks.slice(0,3);
  const older={state:'closed',merged:true,created_at:'2026-12-23T12:00:00Z',body:prior.map(t=>'MOTIL_VALUE_TASK='+t.id).join('\n')};
  const p=await choose({read:reader({history:async branch=>branch.endsWith(prior[0].id)?[older]:[]})});
  assert.equal(p.status,'candidate');assert.equal(p.tasks.length,3);
  assert.deepEqual(p.tasks.map(t=>t.id),manifest.tasks.slice(3).map(t=>t.id));
});
test('overlapping scopes cannot be packed in the same nightly bundle',async()=>{
  const altered={...manifest,tasks:[manifest.tasks[0],{...manifest.tasks[1],paths:manifest.tasks[0].paths}]};
  const p=await choose({manifest:altered});
  assert.equal(p.tasks.length,1);
});
test('no remaining approved tasks and orphan branches do not create work',async()=>{
  assert.equal((await choose({read:reader({history:async()=>[{state:'closed',created_at:'2026-12-23T12:00:00Z'}]})})).reason,'backlog_exhausted');
  assert.equal((await choose({read:reader({branch:async()=>true})})).reason,'orphan_branch');
  assert.equal((await choose({read:reader({history:async()=>Array(100).fill({state:'closed'})})})).reason,'history_incomplete');
});
test('last-minute main, PR or branch changes block publication of a candidate',async()=>{
  let calls=0;
  assert.equal((await choose({read:reader({main:async()=>++calls===1?sha:'b'.repeat(40)})})).reason,'main_changed');
  calls=0;
  assert.equal((await choose({read:reader({open:async()=>++calls===1?[]:[{number:999}]})})).reason,'review_pending');
  calls=0;
  assert.equal((await choose({read:reader({history:async()=>++calls<=manifest.tasks.length?[]:[{state:'closed'}]})})).reason,'history_changed');
  calls=0;
  assert.equal((await choose({read:reader({branch:async()=>++calls>manifest.maxBlocksPerNight})})).reason,'orphan_branch');
});
test('manifest rejects duplicate tasks, path traversal, migrations and workflow edits',()=>{
  for(const path of ['app/api/secret/route.ts','supabase/migrations/unsafe.sql','.github/workflows/ci.yml','components/production/../other.tsx']){
    const broken={...manifest,tasks:[{...manifest.tasks[0],paths:[path,'tests/foo.test.mjs']}]};
    assert.throws(()=>validateManifest(broken));
  }
  assert.throws(()=>validateManifest({...manifest,tasks:[manifest.tasks[0],manifest.tasks[0]]}));
});
test('keeps a single existing job/build and read-only planning; natural first attempt or explicit owner fallback only',()=>{
  const w=readFileSync(new URL('../.github/workflows/motil-nightly-quality.yml',import.meta.url),'utf8');
  assert.equal((w.match(/runs-on:/g)||[]).length,1);
  assert.equal((w.match(/run: pnpm build\b/g)||[]).length,1);
  assert.match(w,/pull-requests: read/);
  assert.match(w,/cron: '17 0 \* \* \*'/);assert.doesNotMatch(w,/^\s+timezone:/m);
  assert.match(w,/id: value_plan\s+if: \$\{\{ success\(\) && github\.run_attempt == 1 && \(github\.event_name == 'schedule' \|\| \(github\.event_name == 'workflow_dispatch' && github\.actor == 'juanvialcomber' && github\.triggering_actor == 'juanvialcomber' && inputs\.manual_recovery_night != ''\)\) \}\}/);
  assert.match(w,/manual_recovery_night:\s+description:[^\n]+\s+required: false\s+type: string\s+default: ''/);
  assert.match(w,/MOTIL_MANUAL_RECOVERY_NIGHT: \$\{\{ inputs\.manual_recovery_night \}\}/);
  assert.match(w,/motil-nightly-value-plan-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.doesNotMatch(w,/contents: write|pull-requests: write|issues: write|MOONSHOT|OPENROUTER|OPENAI_API_KEY/);
});


test('late audit creates a plan for the prior evening only within the bounded delayed window',async()=>{
 const late={...report,generatedAt:'2026-12-26T04:00:00Z'};
 const p=await choose({report:late,now:new Date('2026-12-26T04:10:00Z')});
 assert.equal(p.status,'candidate');assert.equal(p.night,'2026-12-25');
 assert.equal((await choose({report:late,now:new Date('2026-12-26T05:15:00Z')})).status,'candidate');
 const cutoffReport={...report,generatedAt:'2026-12-26T06:30:00Z'};
 assert.equal((await choose({report:cutoffReport,now:new Date('2026-12-26T06:59:59Z')})).status,'candidate');
 assert.equal((await choose({report:cutoffReport,now:new Date('2026-12-26T07:00:00Z')})).reason,'invalid_or_incomplete_night');
 const old={...late,generatedAt:'2026-12-25T04:00:00Z'};
 assert.equal((await choose({report:old,now:new Date('2026-12-26T04:10:00Z')})).reason,'invalid_or_incomplete_night');
});

test('a schedule audit delayed past 02:15 Chile to 05:46 UTC keeps its occurrence night and still rejects stale or manual receipts',async()=>{
 assert.equal(auditNight('2026-12-27T05:46:17Z'),'2026-12-26');
 assert.equal(auditNight('2026-12-27T06:59:59Z'),'2026-12-26');
 assert.equal(auditNight('2026-12-27T07:00:00Z'),null);
 assert.equal(auditNight('2026-12-27T00:16:59Z'),null);
 const delayedRun={...run,sha:'c'.repeat(40),id:'52064658317',createdAt:'2026-12-27T05:46:17Z'};
 const delayedReport={...report,commit:delayedRun.sha,runId:delayedRun.id,generatedAt:'2026-12-27T05:50:00Z'};
 const delayedNow=new Date('2026-12-27T05:55:00Z');
 assert.equal(greenNight(delayedReport,delayedRun,delayedNow),true);
 const p=await choose({report:delayedReport,run:delayedRun,now:delayedNow,read:reader({main:async()=>delayedRun.sha})});
 assert.equal(p.status,'candidate');assert.equal(p.night,'2026-12-26');
 assert.equal((await choose({report:delayedReport,run:{...delayedRun,attempt:2},now:delayedNow,read:reader({main:async()=>delayedRun.sha})})).reason,'invalid_or_incomplete_night');
 assert.equal((await choose({report:{...delayedReport,trigger:'workflow_dispatch'},run:{...delayedRun,event:'workflow_dispatch'},now:delayedNow,read:reader({main:async()=>delayedRun.sha})})).reason,'invalid_or_incomplete_night');
 const earlyReport={...delayedReport,generatedAt:'2026-12-27T05:20:00Z'};
 assert.equal(greenNight(earlyReport,{...delayedRun,createdAt:'2026-12-27T05:00:00Z'},new Date('2026-12-27T06:50:01Z')),true);
 assert.equal(greenNight(earlyReport,{...delayedRun,createdAt:'2026-12-27T05:00:00Z'},new Date('2026-12-27T06:50:00Z')),true);
});

test('report cannot adopt a different UTC occurrence or be generated before the real run',()=>{
 assert.equal(greenNight(report,{...run,createdAt:'2026-12-25T00:17:00Z'},now),false);
 assert.equal(greenNight(report,{...run,createdAt:'2026-12-26T02:00:00Z'},now),false);
 assert.equal(greenNight(report,{...run,createdAt:null},now),false);
});

test('manual producer requires explicit owner input and REST-verified actual actors; ordinary diagnostic remains read-only',async()=>{
 const manualRun={...run,id:'456',event:'workflow_dispatch',createdAt:'2026-12-26T01:20:00Z',
   actor:'juanvialcomber',triggeringActor:'juanvialcomber',manualRecoveryNight:'2026-12-25'};
 const manualReport={...report,trigger:'workflow_dispatch',runId:'456'};
 assert.equal(manualRecoveryRun(manualRun),true);
 const result=await choose({run:manualRun,report:manualReport});
 assert.equal(result.status,'candidate');
 assert.deepEqual(result.manualRecovery,{night:'2026-12-25',actor:'juanvialcomber'});
 for(const patch of [{manualRecoveryNight:''},{manualRecoveryNight:'2026-12-24'},{actor:'other'},
  {triggeringActor:'other'},{triggeringActor:undefined},{attempt:2},{createdAt:'2026-12-26T01:31:00Z'}]){
   const denied=await choose({run:{...manualRun,...patch},report:manualReport});
   assert.equal(denied.reason,'invalid_or_incomplete_night');
 }
 assert.ok(!Object.hasOwn(await choose(),'manualRecovery'));
 const blocked=await choose({run:manualRun,report:manualReport,read:reader({history:async branch=>
  branch.endsWith(manifest.tasks[1].id)?[{state:'closed',created_at:'2026-12-26T01:40:00Z'}]:[]})});
 assert.equal(blocked.reason,'already_proposed_tonight');
 assert.equal((await choose({run:manualRun,report:{...manualReport,counts:{passed:9,failed:0,incomplete:1}}})).reason,'invalid_or_incomplete_night');
});

test('actual daytime #682 retires Minas only with exact merged PR and ancestry, without a fake nightly marker',async()=>{
 const d=daytimeCompleted[0],prior=manifest.tasks.slice(0,2),older={state:'closed',merged:true,created_at:'2026-12-23T12:00:00Z',body:prior.map(t=>'MOTIL_VALUE_TASK='+t.id).join('\n')};
 const proof={number:d.pr,state:'closed',merged:true,merged_at:'2026-12-28T10:08:35Z',merge_commit_sha:d.mergeSha,base:{ref:'main',repo:{full_name:manifest.repository}},head:{ref:d.branch,repo:{full_name:manifest.repository}}};
 const read=reader({pull:async id=>{assert.equal(id,682);return proof},contains:async(a,b)=>a===d.mergeSha&&b===sha,history:async branch=>branch.endsWith(prior[0].id)?[older]:[]});
 const p=await choose({manifest:currentManifest,read});assert.equal(p.status,'candidate');assert.deepEqual(p.tasks.map(x=>x.id),manifest.tasks.slice(3).map(x=>x.id));
 for(const bad of [{pull:async()=>({...proof,merged:false})},{pull:async()=>({...proof,merge_commit_sha:'b'.repeat(40)})},{contains:async()=>false},{pull:async()=>({...proof,head:{...proof.head,ref:'wrong'}})}])assert.equal((await choose({manifest:currentManifest,read:{...read,...bad}})).reason,'daytime_completion_unverified');
 assert.throws(()=>validateManifest({...currentManifest,daytimeCompleted:[...daytimeCompleted,...daytimeCompleted]}));
});
