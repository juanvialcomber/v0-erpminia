import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceLineDifference} from '../lib/project-control/reconciliation-presentation.mjs';

test('shows the exact net difference without rounding or assigning a cost',()=>{
  assert.equal(sourceLineDifference('17081295.0001','17081295'),'0.0001');
  assert.equal(sourceLineDifference('17081295','17081295.0001'),'-0.0001');
  assert.equal(sourceLineDifference('9223372036854775807.01','9223372036854775807.00'),'0.01');
  assert.equal(sourceLineDifference('-1.20','-1.2'),'0');
  assert.equal(sourceLineDifference('2.1','1.1'),'1');
});
test('missing, exponent and formatted amounts are not comparable',()=>{
  for(const malformed of [null,'',0,'17.081.295','2e4','NaN','1,234','1.0000000000001']){
    assert.equal(sourceLineDifference(malformed,'0'),null);
    assert.equal(sourceLineDifference('0',malformed),null);
  }
});
