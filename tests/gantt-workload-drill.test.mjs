import assert from 'node:assert/strict';
import test from 'node:test';
import {filterGanttOverdueQueue,overdueCountsByAssignee,workloadOwnerLabels} from '../lib/gerencia/gantt-workload.mjs';
import {buildGanttOperationalSnapshot} from '../lib/gerencia/gantt-operational-snapshot.mjs';

const day='2026-12-17';
const task=(id,assignee_profile_id,due_date='2026-12-15',priority='medium')=>({
 id,title:id,source_reference:'gantt-review:ot-overdue:2026-12-15',status:'open',priority,due_date,
 created_at:'2026-12-15T13:00:00Z',assignee:'Same Name',assignee_profile_id,
});
const tasks=[task('critical-a','profile-a','2026-12-15','urgent'),task('followup-a','profile-a'),task('followup-b','profile-b'),task('today-b','profile-b',day),task('later-c','profile-c','2026-12-19')];
const events=tasks.map((t,i)=>({id:i+1,commitment_id:t.id,status:'open',previous_status:null,created_at:t.created_at,actor_profile_id:'admin',resolution_note:null}));

test('workload counts reconcile to the same overdue queue and profiles sharing a name remain distinct',()=>{
 const snapshot=buildGanttOperationalSnapshot({day,tasks,events,reviewer:'admin',receipts:[],schedule:[],verificationAvailable:true});
 const {queue,workload}=snapshot;
 const counts=overdueCountsByAssignee(queue);
 assert.deepEqual(workload.map(row=>[row.id,row.overdue]),[['profile-a',2],['profile-b',1],['profile-c',0]]);
 for(const row of workload)assert.equal(counts.get(row.id)??0,row.overdue);
 assert.deepEqual(filterGanttOverdueQueue(queue,{assigneeId:'profile-a'}).map(row=>row.id),['critical-a','followup-a']);
 assert.deepEqual(filterGanttOverdueQueue(queue,{assigneeId:'profile-b',level:'followup'}).map(row=>row.id),['followup-b']);
 assert.deepEqual(filterGanttOverdueQueue(queue,{assigneeId:'profile-b',level:'critical'}),[]);
 assert.notEqual(workloadOwnerLabels(workload).get('profile-a'),workloadOwnerLabels(workload).get('profile-b'));
});

test('old queue entries are still visible globally but cannot be linked by name',()=>{
 const legacy={id:'legacy',assignee:'Same Name',level:'critical'};
 assert.deepEqual(filterGanttOverdueQueue([legacy]),[legacy]);
 assert.deepEqual(filterGanttOverdueQueue([legacy],{assigneeId:'profile-a'}),[]);
 assert.equal(overdueCountsByAssignee([legacy]).size,0);
});
