import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectInvestmentAccumulation as inspect, summarizeInvestmentAccumulations } from '../lib/project-control/daniel-investment-accumulation.mjs';
import { reconcileInvestmentRows } from '../lib/project-control/daniel-reconciliation.ts';

test('a range in the next line is not an accumulator for this line', () => {
  assert.deepEqual(inspect(45, { formula: '=SUM(Z45:CU46)', cached: 100 }, true),
    { cell: 'B45', status: 'mixed_rows', range: 'Z45:CU46' });
  assert.equal(inspect(45, { formula: '=SUM(D46:CU46)' }, true).status, 'mixed_rows');
  assert.equal(inspect(45, { formula: '=SUM(D44:CU45)' }, true).status, 'mixed_rows');
});

test('absolute same-row reference is normalized without certifying a value', () => {
  assert.deepEqual(inspect(53, { formula: '=sum($Z$53:$CU$53)', cached: 101 }, true),
    { cell: 'B53', status: 'same_row', range: 'Z53:CU53' });
});

test('unsupported, cross-sheet, circular and malformed references cannot pass', () => {
  for (const formula of ['=SUM(Hoja2!D45:CU45)', '=D45', '=SUM(D45:CU45)+5', '=SUM(B45:CU45)',
    '=SUM(D46:CU44)', '=SUM(CU45:D45)', '=SUM(Z45:ZZZ45)', '=SUM(D45:CU1048577)']) {
    assert.deepEqual(inspect(45, { formula }, true), { cell: 'B45', status: 'not_verifiable', range: null });
  }
});

test('literal zero is not missing and missing label does not imply missing accumulation', () => {
  assert.equal(inspect(62, null, true).status, 'missing');
  assert.equal(inspect(62, { value: 0 }, true).status, 'not_verifiable');
  assert.equal(inspect(62, { cached: 100 }, true).status, 'not_verifiable');
  assert.equal(inspect(62, null, false).status, 'not_verifiable');
});

test('known workbook geometry gives 8 mixed, 10 same-row and 1 missing without exposing amounts', () => {
  const rows = Array.from({ length: 19 }, (_, i) => {
    const row = i + 45;
    return { source_row: row, source_values: { cells: {
      ['A' + row]: { value: 'Ejecución ficticia ' + row },
      ...(row === 62 ? {} : { ['B' + row]: { formula: '=SUM(D' + row + ':CU' + (row <= 52 ? row + 1 : row) + ')', cached: 454545.12 } }),
    } } };
  });
  const result = reconcileInvestmentRows(rows, [], []);
  assert.deepEqual(summarizeInvestmentAccumulations(result.map(row => row.accumulation)),
    { mixed_rows: 8, same_row: 10, missing: 1, not_verifiable: 0 });
  assert.doesNotMatch(JSON.stringify(result), /454545\.12/);
  const duplicate = reconcileInvestmentRows([...rows, rows[0]], [], []);
  assert.equal(duplicate[0].accumulation.status, 'not_verifiable');
  assert.equal(duplicate[0].accumulation.range, null);
});
