import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pendingDeliveryEvidence, pendingDeliveryFilters, pendingOpeningContext } from '../lib/bodega/pending-deliveries.mjs';

const material = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
const other = 'a4616733-3bd1-45dc-8dfd-b483c22fcce1';
const params = value => new URLSearchParams(value);
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('pending delivery filters accept at most one exact material and one bounded page', () => {
  assert.deepEqual(pendingDeliveryFilters(params('')), { productId: null, page: 0 });
  assert.deepEqual(pendingDeliveryFilters(params({ productId: material.toUpperCase(), page: '2' })), { productId: material, page: 2 });
  for (const value of ['productId=', 'productId=SKU', `productId=${material}&productId=${material}`, 'page=-1', 'page=1e3', 'page=1000000', 'page=2&page=2'])
    assert.equal(pendingDeliveryFilters(params(value)), null);
});

test('pending delivery evidence keeps exact quantity and folio, without exposing unrelated fields', () => {
  const delivery = { id: 'delivery', canonical_product_id: material, quantity: '12345678910123.000001', unit: 'un', created_at: '2026-12-17T13:00:00Z', voucher: { folio: '9223372036854775807', reason: 'not returned' }, created_by: 'private' };
  const product = { id: material, product_code: 'P-1', name: 'Perno', unit: 'un', is_active: true, validation_status: 'valid' };
  const [evidence] = pendingDeliveryEvidence([delivery], [product]);
  assert.deepEqual(evidence, { id: 'delivery', productId: material, quantity: delivery.quantity, unit: 'un', recordedAt: delivery.created_at, sku: 'P-1', productName: 'Perno', canCount: true, folio: '9223372036854775807' });
  assert.equal(pendingDeliveryEvidence([delivery], [{ ...product, is_active: false }])[0].canCount, false);
  assert.equal(pendingDeliveryEvidence([delivery], [{ ...product, id: other }])[0].canCount, false);
  assert.equal(pendingDeliveryEvidence([{ ...delivery, voucher: { folio: 'abc' } }], [])[0].folio, null);
});

test('pending voucher route reuses authorization and is read-only and isolated to Central', () => {
  const route = read('app/api/bodega/vales/route.ts');
  const mode = route.slice(route.indexOf("mode === 'pending_reconciliation'"), route.indexOf("mode === 'catalog'"));
  assert.match(mode, /!access\.can_approve && !access\.can_deliver/);
  assert.match(mode, /eq\('organization_id', org\)\.eq\('code', '002'\)/);
  assert.match(mode, /eq\('organization_id', org\)\.eq\('warehouse_id', warehouse\.id\)\.eq\('status', 'pending'\)/);
  assert.match(mode, /eq\('voucher\.organization_id', org\)\.eq\('voucher\.warehouse_id', warehouse\.id\)/);
  assert.match(mode, /if \(filters\.productId\) pendingQuery = pendingQuery\.eq\('canonical_product_id', filters\.productId\)/);
  assert.match(mode, /quantity:quantity::text/);
  assert.match(mode, /folio:folio::text/);
  assert.doesNotMatch(mode, /\.(insert|update|delete|upsert|rpc)\(/);
});


test('opening context compares recorded timestamps against the exact immutable count', () => {
  const counts = { id: 'count-reference', canonical_product_id: material, organization_id: 'org', warehouse_id: '002', counted_at: '2026-12-17T14:00:00-03:00' };
  const opening = { count_id: 'count-reference', canonical_product_id: material, organization_id: 'org', warehouse_id: '002', publishedAt: '2026-12-17T17:15:00Z', count: counts };
  const evidence = (time, openings) => pendingOpeningContext([{ productId: material, recordedAt: time }], openings)[0].opening;

  assert.deepEqual(evidence('2026-12-17T16:00:00Z', [opening]), { timing: 'before_count', countRegisteredAt: counts.counted_at, publishedAt: opening.publishedAt });
  assert.equal(evidence('2026-12-17T17:02:00Z', [opening]).timing, 'between');
  assert.equal(evidence('2026-12-17T17:16:00Z', [opening]).timing, 'after_opening');
  assert.equal(evidence('2026-12-17T17:00:00Z', [opening]).timing, 'unclear');
  assert.equal(evidence('2026-12-17T17:15:00Z', [opening]).timing, 'unclear');
  assert.equal(evidence('not recorded', [opening]).timing, 'unclear');
  assert.equal(evidence('2026-12-17T17:02:00Z', [{ ...opening, publishedAt: '2026-12-17T16:30:00Z' }]).timing, 'unclear');
  for (const count of [null, { ...counts, organization_id: 'foreign' }, { ...counts, warehouse_id: '003' }, { ...counts, canonical_product_id: other }, { ...counts, id: 'other-count' }]) {
    const result = evidence('2026-12-17T17:02:00Z', [{ ...opening, count }]);
    assert.equal(result.timing, 'unclear');
    assert.equal(result.countRegisteredAt, null);
  }
  assert.equal(evidence('2026-12-17T17:02:00Z', [{ ...opening, canonical_product_id: other }]).timing, 'no_opening');
  assert.equal(evidence('2026-12-17T17:02:00Z', [opening, opening]).timing, 'unverified');
  assert.equal(evidence('2026-12-17T17:02:00Z', null).timing, 'unverified');
});

test('opening context uses posted first openings only and degrades safely if the ledger read is incomplete', () => {
  const route = read('app/api/bodega/vales/route.ts');
  const mode = route.slice(route.indexOf("mode === 'pending_reconciliation'"), route.indexOf("mode === 'catalog'"));
  assert.match(mode, /bodega_motil_stock_counts_v1!bodega_motil_movement_book_v1_count_id_fkey/);
  assert.match(mode, /eq\('organization_id', org\)\.eq\('warehouse_id', warehouse\.id\)\.eq\('movement_kind', 'opening'\)/);
  assert.match(mode, /eq\('posting_state', 'posted'\)\.in\('canonical_product_id', ids\)/);
  assert.match(mode, /openingEvidence.count === openingEvidence.data\?\.length/);
  assert.match(mode, /completeOpeningRead \? openingEvidence.data : null/);
});
