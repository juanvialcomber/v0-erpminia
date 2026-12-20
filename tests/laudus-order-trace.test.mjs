import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { assembleLaudusOrderInvoices, exactInvoiceOrderIds, isLaudusOrderId } from '../lib/finance/laudus-order-trace.mjs';

const origin = { invoiceId: '49312', orderId: '29503', guideId: null, guideNumber: null, status: 'exact_purchase_order' };
const invoice = { id: '49312', number: '55', total: '20326741', currency: 'CLP', issuedAt: '2026-10-14' };
const payment = { id: '49312', paymentCount: 1, paid: '19472676', outstanding: '854065', currency: 'CLP', status: 'partially_paid' };
const migration = readFileSync(new URL('../supabase/migrations/20261217233500_motil_laudus_order_trace_service.sql', import.meta.url), 'utf8');

test('exact input accepts a large ID as text and rejects folios, spaces, wildcards and decimals', () => {
  for (const value of ['29503','9007199254740993']) assert.equal(isLaudusOrderId(value), true);
  for (const value of ['OC-29503',' 29503','29503.1','29503%','0','',29503,null]) assert.equal(isLaudusOrderId(value), false);
});

test('many trace lines become one invoice and payment totals are not multiplied', () => {
  const [result] = assembleLaudusOrderInvoices('29503', Array(9).fill(origin), [origin], [invoice], [payment]);
  assert.deepEqual(result, { ...invoice, paid: '19472676', outstanding: '854065', paymentStatus: 'partially_paid',
    lastPaymentAt: null, guides: [], otherOrders: 0, partialOrigin: false });
  assert.equal(assembleLaudusOrderInvoices('29503', Array(9).fill(origin), [origin], [invoice], [payment]).length, 1);
});

test('ambiguous traces never establish an OC; guides and other OCs remain invoice-level evidence', () => {
  const guide = {...origin, orderId: null, guideId: '100', guideNumber: '5', status: 'exact_waybill'};
  const ambiguous = {...origin, status: 'ambiguous_id', guideId: '600', guideNumber: 'fake'};
  assert.deepEqual(assembleLaudusOrderInvoices('29503', [ambiguous,guide], [], [], []), []);
  const [result] = assembleLaudusOrderInvoices('29503', [origin], [origin,guide,guide,ambiguous,{...origin,orderId:'2'}], [invoice],[payment]);
  assert.deepEqual(result.guides,[{id:'100',number:'5'}]);
  assert.equal(result.otherOrders,1);
  assert.equal(result.partialOrigin,true);
});

test('a source payment does not fabricate a zero or mix a different currency', () => {
  for (const balances of [[], [{...payment,currency:'USD'}], [{...payment,paymentCount:0,paid:'0'}]]) {
    assert.equal(assembleLaudusOrderInvoices('29503',[origin],[origin],[invoice],balances)[0].paid,null);
  }
  assert.equal(assembleLaudusOrderInvoices('29503',[origin],[origin],[],[payment])[0].outstanding,null);
});

test('migration exposes only a service-readable projection, not the raw source or write rights', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema integration;
      create table integration.laudus_purchase_invoice_trace_resolution_v1(
        organization_id uuid, invoice_external_id text, origin_step text, purchase_order_external_id text,
        waybill_external_id text, waybill_number bigint, resolution_status text, private_payload jsonb
      );
      insert into integration.laudus_purchase_invoice_trace_resolution_v1 values
        ('00000000-0000-4000-8000-000000000111','49312','2','29503',null,null,'exact_purchase_order','{}');
    `);
    await db.exec(migration);
    const { rows } = await db.query(`select
      has_table_privilege('service_role','public.motil_laudus_order_trace_service_v1','SELECT') as backend_select,
      has_table_privilege('service_role','public.motil_laudus_order_trace_service_v1','INSERT') as backend_insert,
      has_table_privilege('anon','public.motil_laudus_order_trace_service_v1','SELECT') as anon_select,
      has_table_privilege('authenticated','public.motil_laudus_order_trace_service_v1','SELECT') as client_select,
      has_table_privilege('service_role','integration.laudus_purchase_invoice_trace_resolution_v1','SELECT') as raw_select`);
    assert.deepEqual(rows, [{backend_select:true,backend_insert:false,anon_select:false,client_select:false,raw_select:false}]);
    await db.exec('set role service_role');
    assert.deepEqual((await db.query("select invoice_external_id,purchase_order_external_id from public.motil_laudus_order_trace_service_v1 where purchase_order_external_id='29503'")).rows,
      [{invoice_external_id:'49312',purchase_order_external_id:'29503'}]);
    await assert.rejects(db.query('select private_payload from public.motil_laudus_order_trace_service_v1'));
  } finally { await db.close(); }
});

test('route requires Finance, fences the organization on every source and fails on truncated trace', () => {
  const route = readFileSync('app/api/finance/laudus-order-trace/route.ts','utf8');
  assert.match(route, /requireModuleAccess\(request, MODULE_KEYS\.FIN_FINANZAS\)/);
  assert.match(route, /access\.organizationId !== org/);
  assert.equal((route.match(/\.eq\('organization_id', org\)/g) ?? []).length,7);
  assert.match(route, /linked\.count !== linked\.data\?\.length/);
  assert.match(route, /origins\.count !== origins\.data\?\.length/);
  assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)|\.(rpc|insert|upsert|update|delete)\(/);
});

test('exact invoice lookup keeps all distinct OC IDs but never substitutes a guide or another invoice', () => {
  assert.deepEqual(exactInvoiceOrderIds('49312', [
    origin, origin, {...origin,orderId:'31250'},
    {...origin,invoiceId:'49313',orderId:'777'},
    {...origin,status:'exact_waybill',orderId:'8'},
    {...origin,status:'ambiguous_id',orderId:'9'},
    {...origin,orderId:' OC-1 '},
  ]), ['29503','31250']);
  assert.deepEqual(exactInvoiceOrderIds('55%', [origin]), []);
});

test('invoice selection is exact, read-only and does not try a folio or first candidate', () => {
  const route=readFileSync('app/api/finance/laudus-order-trace/route.ts','utf8');
  assert.match(route,/invoiceIdsRequested.length !== 1/);
  assert.match(route,/\.eq\('external_id', invoiceId\)\.maybeSingle\(\)/);
  assert.match(route,/\.eq\('invoice_external_id', invoiceId\)/);
  assert.match(route,/trace\.count !== trace\.data\?\.length/);
  assert.match(route,/\{ invoice:invoice.data, orderIds, readOnly:true \}/);
});
