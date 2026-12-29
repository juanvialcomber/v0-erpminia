import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareCentralPilot } from '../lib/bodega/central-pilot-review.mjs';

const at = '2026-12-17T20:00:00Z';
const base = { physical: null, laudus: null, opening: null, motil: null, unavailable: [] };
const source = { amount: '0', positions: 1, unit: 'Unidad', state: 'matched', cutoff: at };
const count = { id: 'count', amount: '0.000000', unit: 'unidad', at, decision: 'approved_for_opening' };
const opening = { countId: 'count', amount: '0', unit: 'Unidad' };
const motil = { countId: 'count', amount: '3', unit: 'Unidad' };

test('Laudus observed zero does not stand in for an unregistered count or opening', () => {
  assert.deepEqual(compareCentralPilot({ ...base, laudus: source }), { hasLaudusPosition: true, numbers: 'unknown', step: 'count' });
  assert.deepEqual(compareCentralPilot({ ...base, laudus: {...source, positions: 0}, physical: count }), { hasLaudusPosition: false, numbers: 'unknown', step: 'opening' });
});

test('compares exact decimals in the same unit without treating different cuts as proof of stock', () => {
  assert.equal(compareCentralPilot({ ...base, laudus: source, physical: count }).numbers, 'equal');
  assert.equal(compareCentralPilot({ ...base, laudus: {...source, amount: '123456789012.000002'}, physical: {...count, amount: '123456789012.000001'} }).numbers, 'different');
  assert.equal(compareCentralPilot({ ...base, laudus: {...source, unit: 'caja'}, physical: count }).numbers, 'unit_mismatch');
  assert.equal(compareCentralPilot({ ...base, laudus: {...source, cutoff: null}, physical: count }).numbers, 'unknown');
  assert.equal(compareCentralPilot({ ...base, laudus: {...source, state: 'identity_conflict'}, physical: count }).numbers, 'unknown');
});

test('only an opening backed by its own approved count gets a ledger next step', () => {
  const opened = {...base, laudus: source, physical: count, opening, motil};
  assert.equal(compareCentralPilot(opened).step, 'ledger');
  assert.equal(compareCentralPilot({...opened, motil: null}).step, 'check_records');
  assert.equal(compareCentralPilot({...opened, motil: {...motil, countId: 'other'}}).step, 'check_records');
  assert.equal(compareCentralPilot({...opened, opening: {...opening, amount: '2'}}).step, 'check_records');
  assert.equal(compareCentralPilot({...opened, physical: {...count, decision: null}}).step, 'check_records');
  assert.equal(compareCentralPilot({...opened, physical: {...count, id: 'new'}}).step, 'new_count');
  assert.equal(compareCentralPilot({...opened, physical: {...count, decision: 'recount_required'}}).step, 'recount');
  assert.equal(compareCentralPilot({...opened, unavailable: ['opening'], opening: null}).step, 'unavailable');
});

test('pilot API stays read-only, checks the active organization and filters Bodega Central', () => {
  const route = readFileSync('app/api/bodega/central-pilot/route.ts', 'utf8');
  assert.match(route, /requireModuleAccess\(request, MODULE_KEYS\.BODEGA_INVENTARIO\)/);
  assert.match(route, /access\.organizationId !== org/);
  assert.match(route, /\.eq\('code', '002'\)/);
  assert.equal((route.match(/\.eq\('warehouse_id', warehouseId\)\.eq\('canonical_product_id', id\)/g) || []).length, 3);
  assert.doesNotMatch(route, /export async function (POST|PUT|DELETE|PATCH)|\.(insert|update|upsert|delete)\(/);
  assert.match(route, /'Cache-Control': 'private, no-store'/);
});

test('voucher pilot exposes a reviewed opening for an explicit warehouse-head selection only', () => {
  const route = readFileSync('app/api/bodega/central-pilot/activar-vale/route.ts', 'utf8');
  const evidence = readFileSync('app/api/bodega/central-pilot/route.ts', 'utf8');
  const vouchers = readFileSync('app/api/bodega/vales/route.ts', 'utf8');
  const page = readFileSync('app/dashboard/bodega/vales/page.tsx', 'utf8');
  assert.match(route, /requireModuleAccess\(request, MODULE_KEYS\.BODEGA_INVENTARIO, true\)/);
  assert.match(route, /body\?\.confirmed !== true/);
  assert.match(route, /p_org: context\.organizationId, p_actor: context\.userId/);
  assert.match(evidence, /canSelect: !selection\.error && !selection\.data && !permission\.error && permission\.data === true/);
  assert.match(vouchers, /const stockReconciled = reconciledPositions\.has\(key\);/);
  assert.doesNotMatch(vouchers, /motil_central_voucher_pilot_status_v1/);
  assert.match(page, /qr===v\.qr_reference&&hasRemaining&&l\.nativeStockState!=='blocked'/);
});
