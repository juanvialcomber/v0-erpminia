import assert from 'node:assert/strict';
import test from 'node:test';
import {buildEarlyWarningQueue} from '../lib/gerencia/gantt-early-warning.mjs';
import {buildManagementPerformance} from '../lib/gerencia/gantt-management-performance.mjs';

const day='2026-12-17';
const item=(id,dueDate,status='open',details={})=>({
  id,title:id,module:'mantenimiento',assignee:'QA',dueDate,status,priority:'medium',...details,
});

test('includes due today and the seventh day, not overdue, completed, or unscheduled rows',()=>{
  const result=buildEarlyWarningQueue([
    item('today',day,'in_progress'),item('seventh','2026-12-24','blocked'),
    item('eighth','2026-12-25','blocked'),item('overdue','2026-12-16','blocked'),
    item('done',day,'done'),item('none',null,'blocked'),item('healthy','2026-12-18','in_progress'),
  ],day);
  assert.deepEqual(result.map(({id,level,daysToDue,reasons})=>({id,level,daysToDue,reasons})),[
    {id:'today',level:'attention',daysToDue:0,reasons:['due_today']},
    {id:'seventh',level:'watch',daysToDue:7,reasons:['blocked']},
  ]);
});

test('ranking puts immediate attention first; multiple signals still produce one row',()=>{
  const result=buildEarlyWarningQueue([
    item('postponed','2026-12-22','in_progress',{lastPostponedDay:'2026-12-10'}),
    item('started','2026-12-18','in_progress',{lastStatusChangeDay:'2026-12-13'}),
    item('pending','2026-12-20','open',{priority:'urgent'}),
    item('blocked','2026-12-20','blocked',{priority:'high',lastPostponedDay:'2026-12-16'}),
    item('stale-extension','2026-12-22','in_progress',{lastPostponedDay:'2026-12-09'}),
    item('future-extension','2026-12-22','in_progress',{lastPostponedDay:'2026-12-18'}),
    item('changed','2026-12-18','in_progress',{lastStatusChangeDay:'2026-12-14'}),
  ],day);
  assert.deepEqual(result.map(r=>r.id),['blocked','started','pending','postponed']);
  assert.deepEqual(result[0].reasons,['blocked','high_priority','recent_postponement']);
  assert.deepEqual(result[1].reasons,['no_status_change']);
  assert.deepEqual(result[2].reasons,['not_started','high_priority']);
  assert.deepEqual(result[3].reasons,['recent_postponement']);
});

test('management uses Chile day, real state transitions and audited deadline changes without changing overdue counts',()=>{
  const tasks=[
    {id:'now',title:'Due today',source_reference:'gantt-review:ot-overdue:2026-12-09',status:'open',assignee:'QA',assignee_profile_id:'owner',priority:'medium',due_date:day,created_at:'2026-12-10T15:00:00Z'},
    {id:'late',title:'Overdue',source_reference:'gantt-review:ot-overdue:2026-12-10',status:'open',assignee:'QA',assignee_profile_id:'owner',priority:'medium',due_date:'2026-12-16',created_at:'2026-12-10T15:00:00Z'},
    {id:'moving',title:'Date extended',source_reference:'gantt-review:ot-overdue:2026-12-11',status:'in_progress',assignee:'QA',assignee_profile_id:'owner',priority:'medium',due_date:'2026-12-19',created_at:'2026-12-10T15:00:00Z'},
  ];
  const event=(id,commitment_id,status,previous_status,created_at)=>({id,commitment_id,status,previous_status,created_at,actor_profile_id:'owner',resolution_note:null});
  const ledger=[
    ...tasks.map((t,n)=>event(n+1,t.id,'open',null,t.created_at)),
    event(4,'moving','in_progress','open','2026-12-14T02:30:00Z'),
    event(5,'moving','in_progress','in_progress','2026-12-17T15:00:00Z'),
  ];
  const history=[{id:1,commitment_id:'moving',previous_due_date:'2026-12-17',new_due_date:'2026-12-19',created_at:'2026-12-17T02:00:00Z'}];
  const performance=buildManagementPerformance(tasks,ledger,[],day,'reviewer',true,history);
  assert.deepEqual(performance.riskQueue.map(x=>[x.id,x.reasons]),[
    ['now',['due_today','not_started']],['moving',['no_status_change','recent_postponement']],
  ]);
  assert.deepEqual(performance.queue.map(x=>x.id),['late']);
  assert.equal(performance.summary.overdue,1);
});
