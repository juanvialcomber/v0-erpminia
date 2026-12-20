import assert from 'node:assert/strict';
import test from 'node:test';
import workerCases from './fixtures/production-stock-pla02-worker.json' with { type: 'json' };
import { reconcileStockDay } from '../lib/production/stock-reconciliation.mjs';

for (const [i, { args, select, expected }] of workerCases.entries()) {
  test('PLA-02 conserva la regresión del worker ' + (i + 1), () => {
    assert.deepEqual(select.reduce((node, key) => node?.[key], reconcileStockDay(...args)), expected);
  });
}

const [previous, target] = ['2026-12-01', '2026-12-02'];
const doc = { period_start: '2026-11-30', period_end: target };
function rows(transport, consumption) {
  return [
    ['stock_week_transport_total', { [previous]: 25, [target]: transport }],
    ['stock_week_consumption_plant', { [previous]: -20, [target]: consumption }],
    ['stock_plant_balance_snapshot', { [previous]: 100 }],
  ].map(([record_type, daily_actual_through_cutoff]) => ({ record_type, source_sheet: 'Cierre', normalized_values: { unit: 't', cutoff: target, daily_actual_through_cutoff } }));
}
const transports = [ [2, 2, false], [0, 0, false], [null, null, false], [' ', null, false], [-1, null, true], ['3', null, true] ];
const consumptions = [ [-2, 2, false], [0, 0, false], [undefined, null, false], ['', null, false], [1, null, true], ['-3', null, true] ];
for (const [t, expectedT, badT] of transports) for (const [c, expectedC, badC] of consumptions) {
  test('PLA-02 matriz transporte=' + JSON.stringify(t) + ' consumo=' + JSON.stringify(c), () => {
    const source = rows(t, c);
    const day = reconcileStockDay(source, doc, target);
    assert.equal(day.date, target);
    assert.equal(day.balance.transport, expectedT);
    assert.equal(day.balance.consumption, expectedC);
    assert.deepEqual(day.balance.invalidFlows, [...(badT ? ['transport'] : []), ...(badC ? ['consumption'] : [])]);
    assert.equal(day.balance.status, badT || badC ? 'difference' : 'pending_evidence');
    assert.equal(day.balance.closingReported, null);
    assert.equal(day.balance.closingCalculated, expectedT === null || expectedC === null ? null : 100 + expectedT - expectedC);
    assert.equal(day.balance.independentReceiptVerified, false);
    assert.equal(reconcileStockDay(source, doc).date, expectedT !== null || expectedC !== null ? target : previous);
  });
}

test('invalid-only date stays visible for review without becoming the default', () => {
  const day = reconcileStockDay(rows(-1, 1), doc);
  assert.equal(day.date, previous);
  assert.deepEqual(day.dates, [previous, target]);
  assert.deepEqual(reconcileStockDay(rows(-1, 1), doc, target).balance.invalidFlows, ['transport', 'consumption']);
});

test('overlapping sources do not convert an ambiguous date into a certified result', () => {
  const overlap = rows(2, -2).map(row => ({ ...row, source_sheet: 'Otro' }));
  const day = reconcileStockDay([...rows(-1, 1), ...overlap], doc, target);
  assert.equal(day.balance.status, 'pending_evidence');
  assert.equal(day.balance.closingCalculated, null);
  assert.equal(day.balance.independentReceiptVerified, false);
});
