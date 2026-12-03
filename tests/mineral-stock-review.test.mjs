import assert from 'node:assert/strict';
import test from 'node:test';
import XLSX from 'xlsx';
import { parseMineralStockReview, reconcileMineralStock } from '../lib/production/mineral-stock-review.ts';

const fixture = (edit = () => {}) => {
  const sheet = [
    [null, null, 'PLAN EXTRACCION MINAS'],
    [null, 'STOCK INICIAL PLANTA', 100, 26, 27, 28, 29, 30, 31, 1],
    [null, null, 'TOTAL DON JAIME', 6, 0, 9],
    [null, null, 'TOTAL PEUMO', 4, 0, 9],
    [null, null, 'TOTAL TRANSPORTADO', 10, 0, 18],
    [null, null, 'CONSUMO PLANTA', -4, 0, -2],
    [null, null, 'STOCK PLANTA', 106, 106, 122],
  ];
  edit(sheet);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(sheet), '26 OCT AL 01 NOVIEMBRE 2026');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
};
const name = 'Nueva stock al 27 de octubre 2026.xlsx';

test('reconciles the reported cut, preserves a measured zero and excludes future cells', () => {
  const result = parseMineralStockReview(name, fixture());
  assert.deepEqual(result.days.map(day => [day.date, day.calculated, day.status]), [
    ['2026-10-26', 106, 'matched'], ['2026-10-27', 106, 'matched'],
  ]);
  assert.equal(result.days[1].consumptionDelta, 0);
  assert.equal(result.openingCell, 'C2');
  assert.equal(result.sha256.length, 64);
});

test('does not treat blank consumption or formula-like aggregate zero as a measured zero', () => {
  const result = parseMineralStockReview(name, fixture(sheet => { sheet[5][4] = null; }));
  assert.equal(result.days[1].status, 'incomplete');
  assert.equal(result.days[1].transported, null);
  assert.equal(result.days[1].calculated, null);
});

test('does not carry a discrepant reported balance into the next day', () => {
  const sample = { peumo: 1, donJaime: 1, transported: 2, consumptionDelta: -1, reported: 102 };
  const result = reconcileMineralStock(100, [{ ...sample, date: '2026-10-26' }, { ...sample, date: '2026-10-27' }]);
  assert.equal(result[0].difference, 1);
  assert.equal(result[0].status, 'difference');
  assert.equal(result[1].opening, null);
  assert.equal(result[1].status, 'incomplete');
});

test('rejects a mismatched declared cut and incorrect day headers', () => {
  assert.throws(() => parseMineralStockReview('Nueva stock al 25 de octubre 2026.xlsx', fixture()), /no coincide/);
  assert.throws(() => parseMineralStockReview(name, fixture(sheet => { sheet[1][4] = 25; })), /columnas diarias/);
});
