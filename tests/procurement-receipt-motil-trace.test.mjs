import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import typescript from 'typescript';
import { buildProcurementReceiptMotilTrace } from '../lib/bodega/procurement-receipt-motil-trace.mjs';

const ORG = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
const line = (over) => ({
  lineId: 'l', receiptId: 'r', receiptNumber: 'REC', receivedAt: '2026-12-20T10:00:00Z',
  productId: 'p', sku: 'SKU', productName: 'Mat', unit: 'UND', accepted: '1',
  inPilotStock: true, isActive: true, validationStatus: 'valid', sourceFile: 'public.warehouse_stock', ...over,
});

test('agrupa múltiples líneas de una misma recepción+producto sin duplicar y con decimal exacto', () => {
  const out = buildProcurementReceiptMotilTrace([
    line({ lineId: 'l1', accepted: '0.1' }),
    line({ lineId: 'l2', accepted: '0.2' }),
  ], [{ canonical_product_id: 'p', quantity_delta: '0.300000', reference_doc: 'REC' }]);
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].acceptedQuantity, '0.3');
  assert.equal(out.items[0].acceptedLineCount, 2);
  assert.equal(out.items[0].status, 'recorded_exact_reference');
  assert.equal(out.items[0].bookReferenceQuantity, '0.3');
});

test('separa pendiente por recepción, falta apertura, diferencia de referencia y pruebas UAT', () => {
  const out = buildProcurementReceiptMotilTrace([
    line({ lineId: 'a', receiptId: 'ra', receiptNumber: 'RA', productId: 'pa', accepted: '3', inPilotStock: true }),
    line({ lineId: 'b', receiptId: 'rb', receiptNumber: 'RB', productId: 'pb', accepted: '1', inPilotStock: false }),
    line({ lineId: 'c', receiptId: 'rc', receiptNumber: 'RC', productId: 'pc', accepted: '2' }),
    line({ lineId: 'd', receiptId: 'rd', receiptNumber: 'RD', productId: 'pd', accepted: '1', inPilotStock: false, sku: 'UAT-1', sourceFile: 'UAT_EXCEPTION_FLOW' }),
  ], [
    { canonical_product_id: 'pa', quantity_delta: '3', reference_doc: 'OTRA-REF' },
    { canonical_product_id: 'pc', quantity_delta: '0.5', reference_doc: 'RC' },
  ]);
  const by = Object.fromEntries(out.items.map((i) => [i.key, i]));
  assert.equal(by['ra:pa'].status, 'pending_receipt_opened_product');
  assert.equal(by['ra:pa'].action, 'receipt_in_movements');
  assert.equal(by['rb:pb'].status, 'needs_count_and_opening');
  assert.equal(by['rb:pb'].action, 'count_and_open');
  assert.equal(by['rc:pc'].status, 'reference_quantity_mismatch');
  assert.equal(by['rc:pc'].bookReferenceQuantity, '0.5');
  assert.equal(by['rd:pd'].status, 'test_or_uat');
  assert.equal(out.summary.pendingOperationalCount, 2);
  assert.equal(out.summary.mismatchCount, 1);
  assert.equal(out.summary.testCount, 1);
});

function routeMockDb({ failPilot = false } = {}) {
  const tables = {
    warehouses: [{ id: 'wh002', organization_id: ORG, code: '002' }],
    procurement_operational_receipt_lines: [
      { id: 'l1', receipt_id: 'r1', canonical_product_id: 'p1', accepted: '0.1', organization_id: ORG, quantity_accepted: '0.1', receipt: { id: 'r1', receipt_number: 'REC-1', received_at: '2026-12-20T10:00:00Z', organization_id: ORG } },
      { id: 'l2', receipt_id: 'r1', canonical_product_id: 'p1', accepted: '0.2', organization_id: ORG, quantity_accepted: '0.2', receipt: { id: 'r1', receipt_number: 'REC-1', received_at: '2026-12-20T10:00:00Z', organization_id: ORG } },
      { id: 'l3', receipt_id: 'r2', canonical_product_id: 'p2', accepted: '2', organization_id: ORG, quantity_accepted: '2', receipt: { id: 'r2', receipt_number: 'REC-2', received_at: '2026-12-20T11:00:00Z', organization_id: ORG } },
      { id: 'l4', receipt_id: 'r3', canonical_product_id: 'p3', accepted: '1', organization_id: ORG, quantity_accepted: '1', receipt: { id: 'r3', receipt_number: 'REC-3', received_at: '2026-12-20T12:00:00Z', organization_id: ORG } },
      { id: 'l5', receipt_id: 'r4', canonical_product_id: 'p4', accepted: '1', organization_id: ORG, quantity_accepted: '1', receipt: { id: 'r4', receipt_number: 'REC-4', received_at: '2026-12-20T13:00:00Z', organization_id: ORG } },
      { id: 'l6', receipt_id: 'r5', canonical_product_id: 'p5', accepted: '1', organization_id: ORG, quantity_accepted: '1', receipt: { id: 'r5', receipt_number: 'REC-5', received_at: '2026-12-20T14:00:00Z', organization_id: ORG } },
    ],
    canonical_products_v1: [
      { id: 'p1', product_code: 'P1', name: 'Uno', unit: 'UND', is_active: true, validation_status: 'valid', source_file: 'x', organization_id: ORG },
      { id: 'p2', product_code: 'P2', name: 'Dos', unit: 'UND', is_active: true, validation_status: 'valid', source_file: 'x', organization_id: ORG },
      { id: 'p3', product_code: 'P3', name: 'Tres', unit: 'UND', is_active: true, validation_status: 'valid', source_file: 'x', organization_id: ORG },
      { id: 'p4', product_code: 'P4', name: 'Cuatro', unit: 'UND', is_active: true, validation_status: 'valid', source_file: 'public.warehouse_stock', organization_id: ORG },
      { id: 'p5', product_code: 'UAT-EXC-001', name: 'UAT', unit: 'UND', is_active: false, validation_status: 'invalid', source_file: 'UAT_EXCEPTION_FLOW', organization_id: ORG },
    ],
    bodega_motil_pilot_stock_v1: [
      { canonical_product_id: 'p1', organization_id: ORG, warehouse_id: 'wh002' },
      { canonical_product_id: 'p2', organization_id: ORG, warehouse_id: 'wh002' },
      { canonical_product_id: 'p3', organization_id: ORG, warehouse_id: 'wh002' },
    ],
    bodega_motil_movement_book_v1: [
      { canonical_product_id: 'p1', quantity_delta: '0.3', reference_doc: 'REC-1', organization_id: ORG, warehouse_id: 'wh002', movement_kind: 'receipt', posting_state: 'posted' },
      { canonical_product_id: 'p2', quantity_delta: '0.5', reference_doc: 'REC-2', organization_id: ORG, warehouse_id: 'wh002', movement_kind: 'receipt', posting_state: 'posted' },
    ],
  };
  const get = (row, path) => path.split('.').reduce((o, k) => o?.[k], row);
  return {
    from(table) {
      let rows = [...(tables[table] || [])];
      let start = 0, end = undefined, exact = false;
      const q = {
        select(_cols, opts) { if (opts?.count === 'exact') exact = true; return q; },
        eq(col, val) { rows = rows.filter((r) => get(r, col) === val); return q; },
        gt(col, val) { rows = rows.filter((r) => Number(get(r, col)) > val); return q; },
        in(col, vals) { rows = rows.filter((r) => vals.includes(get(r, col))); return q; },
        order() { return q; },
        range(a, b) { start = a; end = b; return q; },
        maybeSingle: async () => ({ data: rows[0] || null, error: null }),
        then(ok, fail) {
          if (failPilot && table === 'bodega_motil_pilot_stock_v1') return Promise.resolve({ data: null, error: { message: 'pilot down' } }).then(ok, fail);
          return Promise.resolve({ data: rows.slice(start, end === undefined ? undefined : end + 1), count: exact ? rows.length : null, error: null }).then(ok, fail);
        },
      };
      return q;
    },
  };
}

function loadRoute(db) {
  const source = readFileSync(new URL('../app/api/bodega/receipt-motil-trace/route.ts', import.meta.url), 'utf8');
  const out = typescript.transpileModule(source, { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  const modules = {
    'next/server': { NextResponse: { json: (body, init = {}) => ({ body, status: init.status || 200 }) } },
    '@/lib/api/organization-context': { getOrganizationContext: async () => ({ ok: true, organizationId: ORG, userId: 'u1', supabase: db }) },
    '@/lib/api/module-access': { MODULE_KEYS: { BODEGA_INVENTARIO: 'bodega_inventario' }, requireModuleAccess: async () => ({ authorized: true, organizationId: ORG, user: { id: 'u1' } }) },
    '@/lib/bodega/procurement-receipt-motil-trace.mjs': { buildProcurementReceiptMotilTrace },
  };
  runInNewContext(out.outputText, { module, exports: module.exports, require: (n) => { if (!(n in modules)) throw Error(n); return modules[n]; } });
  return module.exports.GET;
}

test('ruta real ejecuta cruce completo y falla cerrado (503) si el piloto no se puede leer', async () => {
  const res = await loadRoute(routeMockDb())({});
  assert.equal(res.status, 200);
  assert.equal(res.body.readOnly, true);
  assert.deepEqual(res.body.summary, { totalGroups: 5, pendingOperationalCount: 2, recordedExactCount: 1, mismatchCount: 1, reviewCount: 0, testCount: 1 });
  const byProduct = Object.fromEntries(res.body.items.map((i) => [i.productId, i]));
  assert.equal(byProduct.p1.acceptedQuantity, '0.3');
  assert.equal(byProduct.p1.status, 'recorded_exact_reference');
  assert.equal(byProduct.p4.action, 'count_and_open');
  assert.equal(byProduct.p5.status, 'test_or_uat');

  const failed = await loadRoute(routeMockDb({ failPilot: true }))({});
  assert.equal(failed.status, 503);
  assert.match(failed.body.error, /No fue posible verificar la trazabilidad completa/);
});

test('integración en pantalla Recepciones existente sin reemplazar inbox ni tocar stock', () => {
  const page = readFileSync(new URL('../app/dashboard/bodega/recepciones/page.tsx', import.meta.url), 'utf8');
  const component = readFileSync(new URL('../components/bodega/procurement-receipt-motil-trace.tsx', import.meta.url), 'utf8');
  assert.match(page, /<ProcurementReceiptInbox\s*\/>/);
  assert.match(page, /<ProcurementReceiptMotilTrace\s*\/>/);
  assert.match(component, /No registres además una recepción manual encima del conteo/);
  assert.doesNotMatch(component, /method:\s*['"]POST/);
});
