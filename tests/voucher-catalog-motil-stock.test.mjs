import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import typescript from 'typescript';
import { uuid, voucherInput } from '../lib/bodega/voucher-input.mjs';
import { parseVoucherFolio } from '../lib/bodega/voucher-queue.mjs';

const org = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
const actor = '6bc039fa-ac0e-4be8-b4ee-444a13996581';
const p1 = '11111111-1111-4111-8111-111111111111';
const p2 = '22222222-2222-4222-8222-222222222222';
const ot = '33333333-3333-4333-8333-333333333333';

class ResponseMock {
  constructor(body, opts = {}) { this.body = body; this.status = opts.status || 200; this.headers = opts.headers || {}; }
  static json(body, opts) { return new ResponseMock(body, opts); }
}

function fixture({ pilotError = false } = {}) {
  const tables = {
    canonical_products_v1: [
      { id: p1, product_code: 'FILTRO1', name: 'Filtro abierto', unit: 'Unidad', organization_id: org, is_active: true, validation_status: 'valid' },
      { id: p2, product_code: 'FILTRO2', name: 'Filtro no abierto', unit: 'Unidad', organization_id: org, is_active: true, validation_status: 'valid' },
    ],
    bodega_inventory_operational_service_v1: [
      { canonical_product_id: p1, organization_id: org, reconciliation_state: 'missing_in_motil', operational_quantity: 99 },
      { canonical_product_id: p2, organization_id: org, reconciliation_state: 'missing_in_motil', operational_quantity: 5 },
    ],
    bodega_motil_pilot_stock_v1: [
      { canonical_product_id: p1, organization_id: org, quantity_on_hand: '10.000000', quantity_reserved: '4.000000', quantity_available: '6.000000' },
    ],
    warehouse_consumption_vouchers: [],
  };
  const db = { from(table) {
    let rows = [...(tables[table] || [])];
    const result = () => (table === 'bodega_motil_pilot_stock_v1' && pilotError ? { data: null, error: { message: 'read failed' } } : { data: rows, error: null });
    const q = {
      select() { return q; },
      eq(k, v) { rows = rows.filter(r => !(k in r) || r[k] === v); return q; },
      in(k, values) { rows = rows.filter(r => !(k in r) || values.includes(r[k])); return q; },
      gt() { return q; }, not() { return q; }, or() { return q; }, order() { return q; }, limit() { return q; },
      then(ok, fail) { return Promise.resolve(result()).then(ok, fail); },
    };
    return q;
  } };
  const source = readFileSync('app/api/bodega/vales/route.ts', 'utf8');
  const output = typescript.transpileModule(source, { compilerOptions: { target: typescript.ScriptTarget.ES2022, module: typescript.ModuleKind.CommonJS, esModuleInterop: true } });
  const module = { exports: {} };
  const modules = {
    'next/server': { NextResponse: ResponseMock },
    '@/lib/bodega/voucher-context': { voucherContext: async () => ({ ok: true, context: { organizationId: org, userId: actor, supabase: db }, access: { can_request: true, can_approve: false, can_deliver: false }, settings: { deliveries_enabled: true } }) },
    '@/lib/bodega/voucher-input.mjs': { uuid, voucherInput },
    '@/lib/bodega/read-voucher-movement-evidence': {},
    '@/lib/bodega/voucher-work-order-evidence.mjs': { exactVoucherWorkOrder: () => null },
    '@/lib/bodega/voucher-queue.mjs': { parseVoucherFolio },
    '@/lib/bodega/pending-deliveries.mjs': { pendingDeliveryEvidence: () => [], pendingDeliveryFilters: () => ({}), pendingOpeningContext: () => [], PENDING_DELIVERY_PAGE_SIZE: 50 },
  };
  runInNewContext(output.outputText, { module, exports: module.exports, console, URL, require(name) { if (!(name in modules)) throw Error('Unexpected module ' + name); return modules[name]; } });
  return () => module.exports.GET({ nextUrl: new URL(`/api/bodega/vales?mode=catalog&q=filtro&workOrderId=${ot}`, 'https://www.motil.app') });
}

test('catalog search exposes real opened MOTIL Central stock separately from Laudus reference', async () => {
  const res = await fixture()();
  assert.equal(res.status, 200);
  assert.equal(res.body.rows.length, 2);
  const opened = res.body.rows.find(r => r.id === p1);
  assert.equal(opened.motilStockStatus, 'opened');
  assert.equal(Number(opened.motilAvailable), 6);
  assert.equal(Number(opened.motilOnHand), 10);
  assert.equal(opened.inventoryContext.reconciliation_state, 'missing_in_motil');
  const notOpened = res.body.rows.find(r => r.id === p2);
  assert.equal(notOpened.motilStockStatus, 'not_opened');
  assert.equal(notOpened.motilAvailable, null);
});

test('catalog search reports unknown (never false not_opened) when MOTIL pilot stock read fails', async () => {
  const res = await fixture({ pilotError: true })();
  assert.equal(res.status, 200);
  for (const row of res.body.rows) {
    assert.equal(row.motilStockStatus, 'unknown');
    assert.equal(row.motilAvailable, null);
  }
});

test('picker and selected lines render MOTIL Central available stock and non-blocking availability warning', () => {
  const page = readFileSync('app/dashboard/bodega/vales/page.tsx', 'utf8');
  assert.match(page, /Saldo MOTIL Central:/);
  assert.match(page, /descuenta saldo\./);
  assert.match(page, /motilRequestWarning\(l\.quantity,l\)/);
  assert.match(page, /motilPickerInfo\(p\)\.text/);
  assert.match(page, /motilPickerInfo\(l\)\.text/);
});
