import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFollowupRecommendations} from '../lib/gerencia/gantt-followup-recommendations.mjs';
import {buildRecurringExceptions} from '../lib/gerencia/gantt-recurring-exceptions.mjs';
import {exceptionRules} from '../lib/gerencia/operational-exceptions.mjs';

const day='2026-12-17';
const observation=(code,date,status='open')=>({source_reference:'gantt-review:'+code+':'+date,created_at:date+'T15:00:00Z',status});

test('recommends only when recent recurrence and an active commitment both exist',()=>{
  const rows=[
    observation('materials-purchase','2026-12-17'),observation('materials-purchase','2026-12-16','done'),
    observation('materials-purchase','2026-11-19','done'),observation('materials-purchase','2026-10-23','done'),
    observation('ot-overdue','2026-12-17'),observation('ot-overdue','2026-12-17'),
    observation('contract-review','2026-12-17','done'),observation('contract-review','2026-12-16','done'),
    observation('credentials-expired','2026-11-18'),observation('credentials-expired','2026-11-19'),
  ];
  const report=buildFollowupRecommendations(buildRecurringExceptions(rows,day));
  assert.equal(report.from,'2026-11-20');
  assert.equal(report.to,day);
  assert.equal(report.recommendations.length,1);
  const row=report.recommendations[0];
  assert.equal(row.code,'materials-purchase');
  assert.equal(row.active,1);
  assert.deepEqual(row.dates,['2026-12-17','2026-12-16']);
  assert.deepEqual(row.priorDates,['2026-11-19','2026-10-23']);
  assert.match(row.confirm,/stock.*reserva.*solicitudes/);
});

test('deduplicates repeated dates and rejects dates outside the agreed windows or an unknown code',()=>{
  const [recent,back]=buildRecurringExceptions([
    observation('contract-file','2026-12-17'),observation('contract-file','2026-12-16'),
    observation('contract-file','2026-11-19','done'),
  ],day);
  const original=recent.entries[0];
  const manipulated={...recent,entries:[
    {...original,code:'unknown'},
    {...original,evidenceDays:['2026-12-17','2026-12-17','2026-12-18','2026-11-19','2026-11-31']},
  ]};
  assert.equal(buildFollowupRecommendations([manipulated,back]).recommendations.length,0);
  assert.equal(buildFollowupRecommendations([{...recent,from:'2026-11-19'},back]),null);
  const report=buildFollowupRecommendations([recent,{...back,to:'2026-12-16'}]);
  assert.deepEqual(report.recommendations[0].priorDates,[]);
  assert.equal(buildFollowupRecommendations([]),null);
});

test('all registered operational indicators have a targeted non-automated review and deterministic rank',()=>{
  const rows=exceptionRules.flatMap(([code])=>[
    observation(code,'2026-12-17'),observation(code,'2026-12-16'),
  ]);
  rows.push(observation('training-overdue','2026-12-15'),observation('materials-purchase','2026-12-17'));
  const periods=buildRecurringExceptions(rows,day);
  const report=buildFollowupRecommendations(periods);
  assert.equal(report.recommendations.length,exceptionRules.length);
  assert.deepEqual(report.recommendations.slice(0,2).map(r=>r.code),['training-overdue','materials-purchase']);
  assert.equal(new Set(report.recommendations.map(r=>r.action)).size,exceptionRules.length);
  assert.deepEqual(buildFollowupRecommendations(buildRecurringExceptions(rows.toReversed(),day)),report);
});
