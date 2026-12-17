import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildAcceptanceFollowup} from '../lib/gerencia/gantt-acceptance-followup.mjs';

const unit=(key,endsOn='2026-12-16')=>({key,endsOn});
const review=(unit_key,decision,evidence_reference=null)=>({unit_key,decision,evidence_reference});
const day='2026-12-17';

test('all 14 canonical Gantt areas appear even without a recorded decision',()=>{
 const model=readFileSync(new URL('../lib/gerencia/gantt-progress.ts',import.meta.url),'utf8');
 const keys=[...model.matchAll(/^    key: '([^']+)',\s*\n    name:/gm)].map(match=>match[1]);
 assert.equal(new Set(keys).size,14);
 const result=buildAcceptanceFollowup(keys.map(key=>unit(key)),[],day);
 assert.equal(result.rows.length,14);
 assert.equal(result.counts.pending,14);
 assert.equal(result.counts.accepted,0);
});

test('corrections, unsupported acceptance, pending, and accepted remain separate and sorted',()=>{
 const result=buildAcceptanceFollowup([
  unit('completed'),unit('unreviewed-today',day),unit('unreviewed-past'),unit('missing'),
  unit('changes-later','2026-12-19'),unit('changes-first','2026-12-13')
 ], [
  review('completed','accepted','evidence-01'),review('missing','accepted','   '),
  review('changes-later','changes_requested'),review('changes-first','changes_requested'),
  review('changes-first','accepted','older evidence')
 ],day);
 assert.deepEqual(result.rows.map(r=>[r.unit.key,r.state,r.pastPlanEnd]),[
  ['changes-first','changes',true],['changes-later','changes',false],
  ['missing','missing',true],['unreviewed-past','pending',true],['unreviewed-today','pending',false],
  ['completed','accepted',false]
 ]);
 assert.deepEqual(result.counts,{changes:2,missing:1,pending:2,accepted:1,unavailable:0});
 assert.equal(result.pastPlanEnd,3);
});

test('unavailable reviews and unverified dates never become overdue acceptance',()=>{
 const units=[unit('a'),unit('b','bad-date')];
 for(const d of [undefined,null,'2026-02-30',day]){
  const result=buildAcceptanceFollowup(units,null,d);
  assert.equal(result.counts.unavailable,2);
  assert.equal(result.counts.pending,0);
  assert.equal(result.pastPlanEnd,null);
  assert.equal(result.rows.some(row=>row.pastPlanEnd),false);
 }
 const noDay=buildAcceptanceFollowup(units,[],undefined);
 assert.equal(noDay.day,null);
 assert.equal(noDay.pastPlanEnd,null);
 const unknown=buildAcceptanceFollowup(units,[review('a','unrecognized')],day);
 assert.equal(unknown.counts.unavailable,1);
 assert.equal(unknown.rows.some(row=>row.pastPlanEnd),false);
});
