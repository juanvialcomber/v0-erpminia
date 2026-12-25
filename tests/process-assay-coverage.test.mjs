import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeProcessAssays } from '../lib/production/process-assay-coverage.mjs';
const row=(id,overrides={})=>({plant_shift_id:id,metallurgy_state:'assayed',head_grade:null,concentrate_grade:null,tailings_grade:null,recovery_reported:null,recovery_by_grades_pct:null,...overrides});
test('missing and blank values are not zeros; a reported zero remains an observation',()=>{
 const x=summarizeProcessAssays([row('a'),row('b',{head_grade:' ',tailings_grade:0,recovery_reported:0,recovery_by_grades_pct:92}),row('c',{head_grade:'0.5',concentrate_grade:12,recovery_by_grades_pct:85}),row('d',{metallurgy_state:'pending',head_grade:50})],4);
 assert.deepEqual(x.fieldEvidence,{head:1,concentrate:1,tailings:1,recoveryReported:1,recoveryDerived:1});
 assert.deepEqual(x.headGrade,{min:0.5,max:0.5,avg:0.5});
 assert.deepEqual(x.tailingsGrade,{min:0,max:0,avg:0});
 assert.deepEqual(x.recovery,{min:0,max:85,avg:42.5});
 assert.equal(x.coveragePct,75);
 assert.equal(x.pendingRows[0].plant_shift_id,'d');
});
test('no recovery or no turns does not manufacture a percentage or range',()=>{
 assert.equal(summarizeProcessAssays([row('a')],1).recovery,null);
 assert.equal(summarizeProcessAssays([],0).coveragePct,null);
});
test('unknown, truncated or duplicate populations publish no coverage',()=>{
 assert.equal(summarizeProcessAssays([],null),null);
 assert.equal(summarizeProcessAssays([row('a')],2),null);
 assert.equal(summarizeProcessAssays([row('a'),row('a')],2),null);
});
