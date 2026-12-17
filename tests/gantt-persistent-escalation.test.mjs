import assert from 'node:assert/strict';
import test from 'node:test';
import {buildPersistentEscalations} from '../lib/gerencia/gantt-persistent-escalation.mjs';
import {buildManagementPerformance} from '../lib/gerencia/gantt-management-performance.mjs';
const day='2026-12-17';
const row=(id,status='open',due_date=null)=>({id,title:id,status,assignee:'QA',assignee_profile_id:'owner',due_date,source_reference:'gantt-review:ot-overdue:2026-12-01',priority:'medium',created_at:'2026-12-01T12:00:00Z'});
const event=(id,commitment_id,status,previous_status,created_at)=>({id,commitment_id,status,previous_status,created_at,actor_profile_id:'owner'});
const late=(id,days,dueDate='2026-12-10')=>({id,days,dueDate});

test('applies exact persistence thresholds and counts a commitment with both signals once',()=>{
  const result=buildPersistentEscalations([
    row('late'),row('blocked','blocked'),row('both','blocked'),row('short','blocked'),row('closed','done','2026-12-10'),
  ],[
    event(11,'blocked','blocked','open','2026-12-15T02:55:00Z'),
    event(12,'both','blocked','open','2026-12-13T14:00:00Z'),
    event(13,'short','blocked','open','2026-12-15T12:00:00Z'),
  ],[late('late',7),late('both',9,'2026-12-08'),late('short',6),late('closed',7)],day);
  assert.deepEqual(result.map(x=>[x.id,x.kind,x.overdueDays,x.blockedDays]),[
    ['both','both',9,4],['late','overdue',7,null],['blocked','blocked',null,3],
  ]);
  assert.equal(result[2].blockedSince,'2026-12-14');
  assert.equal(result[2].dueDate,null);
});

test('same-status activity does not reset a block, but an intervening unblock does',()=>{
  const ledger=[
    event(3,'stable','blocked','open','2026-12-12T12:00:00Z'),
    event(4,'stable','blocked','blocked','2026-12-17T15:00:00Z'),
    event(5,'reset','blocked','open','2026-12-10T12:00:00Z'),
    event(6,'reset','in_progress','blocked','2026-12-15T12:00:00Z'),
    event(7,'reset','blocked','in_progress','2026-12-16T12:00:00Z'),
  ];
  assert.deepEqual(buildPersistentEscalations([row('stable','blocked'),row('reset','blocked'),row('resolved')],ledger,[],day)
    .map(r=>[r.id,r.blockedDays]),[['stable',5]]);
  assert.throws(()=>buildPersistentEscalations([row('missing','blocked')],[],[late('missing',7)],day),/Missing start/);
});

test('reopening restarts continuous overdue age, including when reopened directly into blocked',()=>{
  const data=[row('reopened'),row('direct','blocked')];
  const events=[
    event(1,'reopened','open','done','2026-12-16T12:00:00Z'),
    event(2,'direct','blocked','done','2026-12-14T12:00:00Z'),
  ];
  const result=buildPersistentEscalations(data,events,[late('reopened',10),late('direct',10)],day);
  assert.deepEqual(result.map(r=>[r.id,r.kind,r.daysUnresolved,r.blockedDays]),[['direct','blocked',3,3]]);
});

test('a reassigned deadline is respected; escalation reads reconciled overdue rows only',()=>{
  const task=row('rescheduled','blocked','2026-12-21');
  const events=[event(1,task.id,'open',null,task.created_at),event(2,task.id,'blocked','open','2026-12-12T14:00:00Z')];
  const changes=[{id:1,commitment_id:task.id,previous_due_date:'2026-12-08',new_due_date:'2026-12-21',created_at:'2026-12-16T15:00:00Z'}];
  const performance=buildManagementPerformance([task],events,[],day,'admin',true,changes);
  assert.equal(performance.summary.overdue,0);
  const result=buildPersistentEscalations([task],events,performance.queue,day);
  assert.deepEqual(result.map(r=>[r.id,r.kind,r.overdueDays,r.blockedDays]),[['rescheduled','blocked',null,5]]);
});
