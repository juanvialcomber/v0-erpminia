import test from 'node:test';
import assert from 'node:assert/strict';
import {compareGanttSourceRead,readGanttExceptionOrigin} from '../lib/gerencia/gantt-exception-origin.mjs';
import {exceptionRules} from '../lib/gerencia/operational-exceptions.mjs';

test('saved commitments retain canonical indicator and source day without reading notes',()=>{
  for(const [code,module,label] of exceptionRules){
    assert.deepEqual(readGanttExceptionOrigin('gantt-review:'+code+':2026-12-16'),{code,module,label,day:'2026-12-16'});
  }
  for(const ref of [null,12,'gantt-review:ot-overdue:2026-11-31','gantt-review:ot-overdue:2026-02-29','gantt-review:unknown:2026-12-16','gantt-review:ot-overdue:2026-12-16:extra']){
    assert.equal(readGanttExceptionOrigin(ref),null);
  }
  assert.equal(readGanttExceptionOrigin('gantt-review:ot-overdue:2028-02-29')?.day,'2028-02-29');
});

test('live counts compare only with an observed count from the same day',()=>{
  const live={day:'2026-12-17',total:7};
  assert.equal(compareGanttSourceRead('2026-12-17',7,live),'same_count');
  assert.equal(compareGanttSourceRead('2026-12-17',6,live),'changed_count');
  assert.equal(compareGanttSourceRead('2026-12-16',7,live),'different_day');
  assert.equal(compareGanttSourceRead('2026-12-16',undefined,live),'different_day');
  assert.equal(compareGanttSourceRead('2026-12-17',undefined,live),'unverified');
  assert.equal(compareGanttSourceRead('2026-12-17',-1,live),'unverified');
  assert.equal(compareGanttSourceRead('2026-02-30',7,live),'unverified');
});
