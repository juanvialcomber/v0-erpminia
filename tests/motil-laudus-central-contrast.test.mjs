import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildMotilLaudusContrast, filterContrastItems } from '../lib/bodega/motil-laudus-central-contrast.mjs';

test('contraste compara saldo físico MOTIL contra Laudus 002 y acumula entregas del libro', () => {
  const out = buildMotilLaudusContrast({
    openedRows: [
      { canonical_product_id: 'p1', product_code: 'A1', product_name: 'Perfil', quantity_on_hand: 8, quantity_reserved: 2, quantity_available: 6 },
      { canonical_product_id: 'p2', product_code: 'B2', product_name: 'Tornillo', quantity_on_hand: 10, quantity_reserved: 0, quantity_available: 10 },
      { canonical_product_id: 'p3', product_code: 'C3', product_name: 'Guante', quantity_on_hand: 4, quantity_reserved: 0, quantity_available: 4 },
    ],
    mappingRows: [
      { canonical_product_id: 'p1', external_id: 'L1' },
      { canonical_product_id: 'p2', external_id: 'L2' },
    ],
    stockRows: [
      { product_external_id: 'L1', stock: 10, source_date_to: '2026-12-29T09:10:34Z', synced_at: '2026-12-29T12:00:00Z' },
      { product_external_id: 'L2', stock: 10, source_date_to: '2026-12-29T09:10:34Z', synced_at: '2026-12-29T12:00:00Z' },
      { product_external_id: 'OTRA-BODEGA', stock: 999 },
    ],
    bookRows: [
      { canonical_product_id: 'p1', movement_kind: 'opening', quantity_delta: 10 },
      { canonical_product_id: 'p1', movement_kind: 'delivery', quantity_delta: -2 },
      { canonical_product_id: 'p2', movement_kind: 'opening', quantity_delta: 10 },
      { canonical_product_id: 'p3', movement_kind: 'opening', quantity_delta: 4 },
    ],
  });

  const [a, b, c] = out.items;
  assert.equal(a.motilOnHand, 8);
  assert.equal(a.motilAvailable, 6);
  assert.equal(a.motilDelivered, 2);
  assert.equal(a.laudusOnHand, 10);
  assert.equal(a.difference, -2);
  assert.equal(a.status, 'diverged');
  assert.equal(a.bookState, 'consistent');

  assert.equal(b.status, 'aligned');
  assert.equal(c.laudusOnHand, null, 'ausencia en snapshot Laudus no se convierte en cero falso');
  assert.equal(c.status, 'not_in_laudus_002');
  assert.equal(out.summary.divergedCount, 1);
  assert.equal(out.summary.alignedCount, 1);
  assert.equal(out.summary.notInLaudusCount, 1);
  assert.equal(out.summary.totalMotilDelivered, 2);
  assert.equal(out.summary.totalLaudusKnownOnHand, 20);
});

test('libro inconsistente e incompleto se reportan honestamente y filtros funcionan', () => {
  const base = {
    openedRows: [{ canonical_product_id: 'p1', product_code: 'ACERO111', product_name: 'Acero', quantity_on_hand: 5, quantity_reserved: 0, quantity_available: 5 }],
    mappingRows: [{ canonical_product_id: 'p1', external_id: 'L1' }, { canonical_product_id: 'p1', external_id: 'L1B' }],
    stockRows: [{ product_external_id: 'L1', stock: 5 }, { product_external_id: 'L1B', stock: 2 }],
  };
  const out = buildMotilLaudusContrast({ ...base, bookRows: [{ canonical_product_id: 'p1', movement_kind: 'opening', quantity_delta: 3 }] });
  assert.equal(out.items[0].laudusOnHand, 7);
  assert.equal(out.items[0].mappingState, 'multiple_skus');
  assert.equal(out.items[0].bookState, 'out_of_sync');
  assert.equal(out.summary.bookOutOfSyncCount, 1);
  assert.equal(filterContrastItems(out.items, { state: 'book_out_of_sync' }).length, 1);
  assert.equal(filterContrastItems(out.items, { state: 'all', q: 'acero111' }).length, 1);
  assert.equal(filterContrastItems(out.items, { state: 'all', q: 'inexistente' }).length, 0);

  const unknown = buildMotilLaudusContrast({ ...base, bookRows: [], bookComplete: false });
  assert.equal(unknown.items[0].bookState, 'unknown');
  assert.equal(unknown.summary.bookOutOfSyncCount, 0);
});

test('ruta y página son read-only, acotan bodega 002 y no consultan operational_quantity consolidado', () => {
  const route = readFileSync(new URL('../app/api/bodega/motil-laudus-contrast/route.ts', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../app/dashboard/bodega/contraste-central/page.tsx', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../app/dashboard/bodega/layout.tsx', import.meta.url), 'utf8');
  assert.match(route, /requireModuleAccess\(request, MODULE_KEYS\.BODEGA_INVENTARIO\)/);
  assert.match(route, /\.eq\('warehouse_external_id', '002'\)/);
  assert.doesNotMatch(route, /bodega_inventory_operational_service_v1|operational_quantity/);
  assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/);
  assert.match(page, /Solo lectura/);
  assert.match(layout, /contraste-central/);
});
