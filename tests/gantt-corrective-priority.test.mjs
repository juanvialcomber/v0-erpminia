import assert from 'node:assert/strict';
import test from 'node:test';
import {rankCorrectiveActions} from '../lib/gerencia/gantt-corrective-priority.mjs';
import {buildManagementPerformance} from '../lib/gerencia/gantt-management-performance.mjs';

const cutoff='2026-12-17';
const item=(id,dueDate,status='open',priority='medium')=>({id,title:id,module:'mantenimiento',assignee:'QA',dueDate,status,priority});

test('separates today, review and followup; does not turn a missing deadline into overdue',()=>{
  const queue=rankCorrectiveActions([
    item('overdue','2026-12-16','open','urgent'),item('deadline-today',cutoff,'in_progress'),
    item('blocked-soon','2026-12-20','blocked'),item('normal-overdue','2026-12-16'),
    item('blocked-undated',null,'blocked'),item('unscheduled',null),item('later','2026-12-30','open','low'),
    item('done',cutoff,'done','urgent'),item('near','2026-12-19'),
  ],cutoff,[],[{id:'overdue',level:'critical'}]);
  assert.deepEqual(queue.map(({id,tier,next})=>[id,tier,next]),[
    ['overdue','today','recovery'],['blocked-soon','today','unblock'],['deadline-today','today','check_progress'],
    ['normal-overdue','review','recovery'],['blocked-undated','review','unblock'],['near','review','start'],
    ['unscheduled','followup','set_deadline'],['later','followup','check_progress'],
  ]);
  assert.equal(queue.find(x=>x.id==='blocked-undated').days,null);
  assert.deepEqual(queue.find(x=>x.id==='blocked-undated').reasons,['no_deadline','blocked']);
  assert.deepEqual(queue.find(x=>x.id==='overdue').reasons,['overdue','priority_urgent']);
});

test('reuses early warnings and critical escalations; uses stable order and leaves input unmodified',()=>{
  const rows=[
    item('stale','2026-12-23','in_progress'),item('critical','2026-12-10','open','low'),
    item('Z',null),item('A',null),
  ].map(Object.freeze);
  const risk=[{id:'stale',reasons:['recent_postponement']}];
  const escalation=[{id:'critical',level:'critical'}];
  const result=rankCorrectiveActions(rows,cutoff,risk,escalation);
  assert.deepEqual(result.map(x=>[x.id,x.tier]),[
    ['critical','today'],['stale','review'],['A','followup'],['Z','followup'],
  ]);
  assert.equal(result[0].priority,'low');
  assert.deepEqual(result[1].reasons,['scheduled','recent_postponement']);
  assert.deepEqual(rankCorrectiveActions(rows.toReversed(),cutoff,risk,escalation),result);
  assert.throws(()=>rankCorrectiveActions([item('invalid','not a date')],cutoff),/Invalid commitment deadline/);
});

test('the dashboard recommendation uses the audited current date and does not change overdue counts',()=>{
  const row={id:'1',title:'Revisar OT',source_reference:'gantt-review:ot-overdue:2026-12-11',status:'blocked',assignee:'QA',assignee_profile_id:'profile',priority:'medium',created_at:'2026-12-11T15:00:00Z',due_date:'2026-12-19'};
  const ledger=[
    {id:1,commitment_id:'1',status:'open',previous_status:null,created_at:row.created_at,actor_profile_id:'profile'},
    {id:2,commitment_id:'1',status:'blocked',previous_status:'open',created_at:'2026-12-16T15:00:00Z',actor_profile_id:'profile'},
  ];
  const history=[{id:1,commitment_id:'1',previous_due_date:'2026-12-16',new_due_date:'2026-12-19',created_at:'2026-12-17T02:30:00Z'}];
  const current=buildManagementPerformance([row],ledger,[],cutoff,'admin',true,history);
  assert.equal(current.summary.overdue,0);
  assert.equal(current.correctivePriority[0].tier,'today');
  assert.equal(current.correctivePriority[0].dueDate,'2026-12-19');
  assert.deepEqual(current.correctivePriority[0].reasons,['due_soon','blocked','recent_postponement']);
  assert.equal(current.riskQueue.length,1);
});
