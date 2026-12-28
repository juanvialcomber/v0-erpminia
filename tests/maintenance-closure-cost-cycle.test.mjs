import test from 'node:test';
import assert from 'node:assert/strict';
import {currentClosureSnapshot} from '../lib/maintenance/closure-cost-cycle.mjs';
test('technical close never reuses a previous cycle cost',()=>{
  const closure={payload:{technical_close:true,previous_closure_sequence:3}};
  assert.equal(currentClosureSnapshot({closure_sequence:3,total:90},closure),null);
  assert.deepEqual(currentClosureSnapshot({closure_sequence:4,total:100},closure),{closure_sequence:4,total:100});
  assert.equal(currentClosureSnapshot({closure_sequence:3},{payload:{technical_close:true}}),null);
  assert.deepEqual(currentClosureSnapshot({closure_sequence:3},{payload:{}}),{closure_sequence:3});
});
