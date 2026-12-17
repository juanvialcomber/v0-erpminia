import assert from 'node:assert/strict';
import test from 'node:test';
import {buildRecurringExceptions} from '../lib/gerencia/gantt-recurring-exceptions.mjs';

const cutoff='2026-12-17';
const item=(code,sourceDay,status='open',created_at=sourceDay+'T13:00:00Z')=>({source_reference:'gantt-review:'+code+':'+sourceDay,status,created_at});

test('a recorded indicator repeats on different days, not when another commitment is assigned that day',()=>{
  const rows=[
    item('ot-overdue','2026-12-17'),item('ot-overdue','2026-12-17','done'),item('ot-overdue','2026-12-16','done'),
    item('contract-file','2026-12-17'),item('contract-file','2026-12-17','blocked'),
    item('contract-review','2026-12-16'),
  ];
  const [period]=buildRecurringExceptions(rows,cutoff);
  assert.equal(period.trackedDays,2);
  assert.equal(period.linkedCommitments,6);
  assert.equal(period.recurringTypes,1);
  assert.deepEqual(period.entries[0],{
    code:'ot-overdue',module:'mantenimiento',label:'OT activas con fecha vencida',commitments:3,active:1,
    evidenceDays:['2026-12-17','2026-12-16'],firstSeen:'2026-12-16',lastSeen:'2026-12-17',
  });
  assert.equal(period.entries.find(r=>r.code==='contract-file').evidenceDays.length,1);
  assert.equal(period.entries.find(r=>r.code==='contract-review').module,'legal');
  assert.deepEqual(buildRecurringExceptions(rows.toReversed(),cutoff),buildRecurringExceptions(rows,cutoff));
});

test('uses source day rather than commitment creation; 28 and 56 day boundaries are inclusive',()=>{
  const rows=[
    item('ot-overdue','2026-11-20'),
    item('ot-overdue','2026-11-19','open','2026-11-21T01:00:00Z'),
    item('ot-overdue','2026-10-23'),
    item('ot-overdue','2026-10-22'),
  ];
  const [recent,extended]=buildRecurringExceptions(rows,cutoff);
  assert.equal(recent.from,'2026-11-20');
  assert.equal(extended.from,'2026-10-23');
  assert.deepEqual(recent.entries[0].evidenceDays,['2026-11-20']);
  assert.deepEqual(extended.entries[0].evidenceDays,['2026-11-20','2026-11-19','2026-10-23']);
  assert.equal(extended.to,cutoff);
  assert.equal(extended.recurringTypes,1);
});

test('invalid, future and unrecognized references are excluded, not classified from free text',()=>{
  const rows=[
    item('ot-overdue','2026-12-18','open','2026-12-17T15:00:00Z'),
    item('ot-overdue','2026-12-17','open','2026-12-17T02:59:59Z'),
    item('ot-overdue','2026-11-31','done','2026-12-01T15:00:00Z'),
    {...item('unknown','2026-12-17'),title:'Credenciales vencidas'},
    item('unknown','2026-12-02','open','2026-10-15T15:00:00Z'),
  ];
  const [period]=buildRecurringExceptions(rows,cutoff);
  assert.equal(period.entries.length,0);
  assert.equal(period.excludedCommitments,4);
  assert.equal(period.trackedDays,0);
  assert.throws(()=>buildRecurringExceptions(rows,'not a date'),/Invalid recurrence cutoff/);
});
