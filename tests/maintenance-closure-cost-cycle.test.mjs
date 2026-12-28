import test from 'node:test';
import assert from 'node:assert/strict';
import {currentClosureSnapshot} from '../lib/maintenance/closure-cost-cycle.mjs';
test('technical close requires exact next sequence and matching immutable reconciliation receipt',()=>{
  const closure={id:12,payload:{technical_close:true,previous_closure_sequence:3}};
  const snapshot={id:'current',closure_sequence:4,total:100};
  const receipt={payload:{close_event_id:'12',result:{closure_sequence:4,snapshot_id:'current'}}};
  assert.equal(currentClosureSnapshot({id:'prior',closure_sequence:3,total:90},closure,receipt),null);
  assert.equal(currentClosureSnapshot({...snapshot,closure_sequence:5},closure,receipt),null);
  assert.equal(currentClosureSnapshot(snapshot,closure),null);
  assert.equal(currentClosureSnapshot(snapshot,closure,{payload:{...receipt.payload,close_event_id:'11'}}),null);
  assert.equal(currentClosureSnapshot({...snapshot,id:'other'},closure,receipt),null);
  assert.deepEqual(currentClosureSnapshot(snapshot,closure,receipt),snapshot);
  assert.equal(currentClosureSnapshot(snapshot,{payload:{technical_close:true}},receipt),null);
  assert.deepEqual(currentClosureSnapshot({closure_sequence:3},{payload:{}}),{closure_sequence:3});
});
