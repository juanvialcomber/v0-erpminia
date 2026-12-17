import assert from 'node:assert/strict';
import test from 'node:test';
import {formatGanttEvidence} from '../lib/gerencia/gantt-document-evidence.mjs';
import {buildFollowupRecommendations} from '../lib/gerencia/gantt-followup-recommendations.mjs';
import {buildGanttOperationalSnapshot} from '../lib/gerencia/gantt-operational-snapshot.mjs';

const day='2026-12-17';
const stamp=day=>day+'T15:00:00Z';
const task=(id,code,date,status,due_date,priority='medium')=>({
  id,title:id,source_reference:'gantt-review:'+code+':'+date,status,priority,due_date,
  created_at:stamp(date),assignee_profile_id:'owner',assignee:'QA owner',
});
const createLedger=(id,position,created)=>event(position,id,'open',null,created);
const event=(id,commitment_id,status,previous_status,day)=>({
  id,commitment_id,status,previous_status,created_at:stamp(day),actor_profile_id:'owner',
  resolution_note:status==='done'?'Validación registrada':null,
});
const tasks=[
  task('blocked','ot-overdue','2026-12-01','blocked','2026-12-08','urgent'),
  task('due','ot-overdue','2026-12-16','open','2026-12-18','urgent'),
  task('verified','contract-file','2026-12-13','done','2026-12-16'),
  task('other-owner-same-day','ot-overdue','2026-12-16','done','2026-12-21'),
  task('rescheduled','materials-purchase','2026-12-03','in_progress','2026-12-25'),
];
const events=[
  createLedger('blocked',1,'2026-12-01'),createLedger('rescheduled',2,'2026-12-03'),
  event(3,'rescheduled','in_progress','open','2026-12-07'),
  event(4,'blocked','blocked','open','2026-12-12'),
  createLedger('verified',5,'2026-12-13'),event(6,'verified','done','open','2026-12-15'),
  createLedger('due',7,'2026-12-16'),createLedger('other-owner-same-day',8,'2026-12-16'),
  event(9,'other-owner-same-day','done','open','2026-12-17'),
];
const document={id:'a2645d37-57bf-4f99-bcc3-32b9771dd5c5',version:'1'};
const receipts=[{closure_event_id:6,commitment_id:'verified',evidence_reference:formatGanttEvidence('Archivo revisado',document),review_note:'Resultado revisado',verified_at:stamp('2026-12-17')}];
const schedule=[{id:1,commitment_id:'rescheduled',previous_due_date:'2026-12-15',new_due_date:'2026-12-25',created_at:stamp('2026-12-16')}];
const input={tasks,events,receipts,schedule,day,reviewer:'reviewer',verificationAvailable:true};

test('one audited snapshot feeds overdue, early warnings, recommendations, and the executive totals without double counting',()=>{
  const out=buildGanttOperationalSnapshot(input);
  assert.equal(out.day,day);
  assert.deepEqual(out.queue.map(x=>x.id),['blocked']);
  assert.deepEqual(out.riskQueue.map(x=>x.id),['due']);
  assert.deepEqual(out.persistentEscalations.map(x=>[x.id,x.kind,x.overdueDays,x.blockedDays]),[['blocked','both',9,5]]);
  assert.deepEqual(out.executiveRisk.total,{commitments:2,today:2,overdue:1,upcoming:1,persistent:1,recurring:1});
  assert.equal(out.executiveRisk.activeCount,3);
  const rec=out.recurringExceptions[0].entries.find(x=>x.code==='ot-overdue');
  assert.deepEqual(rec.evidenceDays,['2026-12-16','2026-12-01']);
  assert.equal(rec.active,2);
  assert.equal(rec.commitments,3);
  const followup=buildFollowupRecommendations(out.recurringExceptions);
  assert.deepEqual(followup.recommendations.map(x=>[x.code,x.active,x.dates]),[['ot-overdue',2,['2026-12-16','2026-12-01']]]);
  assert.equal(out.closures.find(x=>x.id==='verified').receipt.kind,'storage-checked');
  assert.equal(out.documentCoverage.checked,1);
  assert.equal(out.documentCoverage.eligible,2);
});

test('missing verification storage does not erase live queues and an inconsistent audit cannot yield reassuring zero counts',()=>{
  const out=buildGanttOperationalSnapshot({...input,verificationAvailable:false});
  assert.equal(out.documentCoverage,null);
  assert.equal(out.verificationAvailable,false);
  assert.equal(out.executiveRisk.total.commitments,2);
  assert.equal(out.closures.find(x=>x.id==='verified').receipt,null);
  assert.throws(()=>buildGanttOperationalSnapshot({...input,events:events.filter(x=>x.id!==4)}),/Incomplete ledger/);
});
