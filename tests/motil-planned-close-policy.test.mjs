import test from 'node:test';
import assert from 'node:assert/strict';
import { canLeaveFluidsUnreported, isScheduledPreventiveOrder } from '../lib/maintenance/planned-close-policy.mjs';

const planned = { work_type: 'preventive', scheduled_date: '2026-12-22' };
test('only a stored schedule with preventive work type qualifies', () => {
  assert.equal(isScheduledPreventiveOrder(planned), true);
  assert.equal(isScheduledPreventiveOrder({...planned, work_type:'preventivo'}), true);
  assert.equal(isScheduledPreventiveOrder({...planned, scheduled_date:null}), false);
  for (const work_type of ['emergency', 'corrective', 'inspection', 'general', null]) {
    assert.equal(isScheduledPreventiveOrder({...planned, work_type}), false);
    assert.equal(canLeaveFluidsUnreported({...planned, work_type}, null, 0, 0), false);
  }
});

test('unknown fluids allowed only when all evidence queries confirm zero records', () => {
  assert.equal(canLeaveFluidsUnreported(planned, null, 0, 0), true);
  for (const [declaration,usage,waste] of [[{},0,0],[null,1,0],[null,0,1],[null,undefined,0],[null,0,null]]) {
    assert.equal(canLeaveFluidsUnreported(planned,declaration,usage,waste),false);
  }
});
