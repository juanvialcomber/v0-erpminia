import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import typescript from 'typescript';
import { buildMotilAutonomyReadiness, summarizeMotilAutonomyItems } from '../lib/bodega/motil-autonomy-readiness.mjs';

const ORG = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
const basePilot = (pid = 'p1', sid = 's1') => ({
  canonical_product_id: pid, stock_id: sid, product_code: pid.toUpperCase(), product_name: `Prod ${pid}`, unit_of_measure: 'UND', opened_at: '2026-12-29T10:00:00Z',
});
const baseStock = (pid = 'p1', sid = 's1', onHand = '0.3', reserved = '0') => ({
  id: sid, canonical_product_id: pid, quantity_on_hand: onHand, quantity_reserved: reserved,
});
const baseBook = (sid = 's1', deltas = [['opening', '0.1'], ['receipt', '0.2']]) =>
  deltas.map(([kind, delta]) => ({ stock_id: sid, movement_kind: kind, quantity_delta: delta, posting_state: 'posted' }));

test('consistencia exacta BigInt 0.1+0.2=0.3 y contraste Laudus solo informativo', () => {
  const out = buildMotilAutonomyReadiness({
    pilotRows: [basePilot('p1'), basePilot('p2', 's2')],
    stockRows: [baseStock('p1', 's1', '0.3'), baseStock('p2', 's2', '5')],
    bookRows: [...baseBook('s1'), ...baseBook('s2', [['opening', '5']])],
    mappingRows: [{ canonical_product_id: 'p1', external_id: 'ext1' }],
    laudusStocks: [{ product_external_id: 'ext1', stock: 99, source_date_to: '2026-12-29' }],
  });
  assert.equal(out.summary.openedCount, 2);
  assert.equal(out.summary.readyCount, 2);
  assert.equal(out.summary.bookOutOfSyncCount, 0);
  assert.equal(out.summary.readyAndLaudusAlignedCount, 0);
  assert.equal(out.summary.readyButLaudusDiffersCount, 2);
  assert.equal(out.items.find((i) => i.canonicalProductId === 'p1').laudusState, 'diverged');
  assert.equal(out.items.find((i) => i.canonicalProductId === 'p2').laudusState, 'not_in_laudus_002');
  assert.equal(out.source.laudusSourceDateTo, '2026-12-29');
});

test('usa warehouse_stock real (no solo la vista piloto) y detecta descuadre libro vs saldo o reservado inválido', () => {
  const out = buildMotilAutonomyReadiness({
    pilotRows: [{ ...basePilot('p1', 's1'), quantity_on_hand: '99' }],
    stockRows: [baseStock('p1', 's1', '4', '0')],
    bookRows: baseBook('s1', [['opening', '3']]),
  });
  assert.equal(out.items[0].status, 'book_out_of_sync');
  assert.equal(out.items[0].bookDifference, '1');
  assert.equal(out.summary.readyCount, 0);

  const reservedBad = buildMotilAutonomyReadiness({
    pilotRows: [basePilot('p1')], stockRows: [baseStock('p1', 's1', '2', '3')],
    bookRows: baseBook('s1', [['opening', '2']]),
  });
  assert.equal(reservedBad.items[0].status, 'book_out_of_sync');
  assert.equal(reservedBad.items[0].balancesValid, false);

  const duplicateStock = buildMotilAutonomyReadiness({
    pilotRows: [basePilot('p1')],
    stockRows: [baseStock('p1', 's1', '2'), baseStock('p1', 's1b', '2')],
    bookRows: baseBook('s1', [['opening', '2']]),
  });
  assert.equal(duplicateStock.items[0].status, 'book_out_of_sync');
  assert.equal(duplicateStock.items[0].uniqueStockOk, false);

  const noOpening = buildMotilAutonomyReadiness({
    pilotRows: [basePilot('p1')], stockRows: [baseStock('p1', 's1', '2')],
    bookRows: baseBook('s1', [['receipt', '2']]),
  });
  assert.equal(noOpening.items[0].status, 'book_out_of_sync');
  assert.equal(noOpening.items[0].hasOpening, false);
});

test('libro consistente con cola de conciliación pendiente no se marca listo_autonomous', () => {
  const out = buildMotilAutonomyReadiness({
    pilotRows: [basePilot('p1')], stockRows: [baseStock('p1', 's1', '2')],
    bookRows: baseBook('s1', [['opening', '2']]),
    queueRows: [{ canonical_product_id: 'p1', quantity: '0.5' }, { canonical_product_id: 'p1', quantity: '0.25' }],
  });
  assert.equal(out.items[0].status, 'pending_reconciliation');
  assert.equal(out.items[0].bookConsistent, true);
  assert.equal(out.items[0].pendingQueueCount, 2);
  assert.equal(out.items[0].pendingQueueQuantity, '0.75');
  assert.equal(out.summary.materialsWithPendingQueueCount, 1);
  assert.equal(out.summary.readyCount, 0);
});

test('acepta quantity_delta negativos de entregas y ajustes de salida sin marcar libro consistente como descuadrado', () => {
  const out = buildMotilAutonomyReadiness({
    pilotRows: [basePilot('p1')], stockRows: [baseStock('p1', 's1', '7.5', '0')],
    bookRows: baseBook('s1', [['opening', '10'], ['delivery', '-2'], ['adjustment', '-0.5']]),
  });
  assert.equal(out.items[0].status, 'ready_autonomous');
  assert.equal(out.items[0].bookConsistent, true);
  assert.equal(out.items[0].bookSum, '7.5');
  assert.equal(out.summary.readyCount, 1);
  assert.equal(out.summary.bookOutOfSyncCount, 0);

  const negativeOnHand = buildMotilAutonomyReadiness({
    pilotRows: [basePilot('p1')], stockRows: [baseStock('p1', 's1', '-1', '0')],
    bookRows: baseBook('s1', [['opening', '1'], ['delivery', '-2']]),
  });
  assert.equal(negativeOnHand.items[0].status, 'book_out_of_sync');
  assert.equal(negativeOnHand.items[0].balancesValid, false);
});

function routeMockDb({ failBook = false, failQueue = false } = {}) {
  const tables = {
    warehouses: [{ id: 'wh002', code: '002', organization_id: ORG }],
    bodega_motil_pilot_stock_v1: [
      { canonical_product_id: 'p1', stock_id: 's1', product_code: 'P1', product_name: 'Uno', unit_of_measure: 'UND', warehouse_id: 'wh002', organization_id: ORG },
      { canonical_product_id: 'p2', stock_id: 's2', product_code: 'P2', product_name: 'Dos', unit_of_measure: 'UND', warehouse_id: 'wh002', organization_id: ORG },
    ],
    warehouse_stock: [
      { id: 's1', canonical_product_id: 'p1', quantity_on_hand: '2', quantity_reserved: '0', warehouse_id: 'wh002', organization_id: ORG },
      { id: 's2', canonical_product_id: 'p2', quantity_on_hand: '4', quantity_reserved: '0', warehouse_id: 'wh002', organization_id: ORG },
    ],
    bodega_motil_movement_book_v1: [
      { stock_id: 's1', movement_kind: 'opening', quantity_delta: '2', posting_state: 'posted', warehouse_id: 'wh002', organization_id: ORG },
      { stock_id: 's2', movement_kind: 'opening', quantity_delta: '4', posting_state: 'posted', warehouse_id: 'wh002', organization_id: ORG },
    ],
    warehouse_voucher_stock_reconciliation_queue: [],
    bodega_stock_authority_cutovers: [],
    warehouse_voucher_settings: [{ enabled: true, deliveries_enabled: true, weekend_authorizations: true, organization_id: ORG }],
    'integration.laudus_products': [
      { canonical_product_id: 'p1', external_id: 'e1', sku: 'E1', organization_id: ORG },
      { canonical_product_id: 'p2', external_id: 'e2', sku: 'E2', organization_id: ORG },
    ],
    'integration.laudus_product_stock': [
      { product_external_id: 'e1', stock: 2, warehouse_external_id: '002', source_date_to: '2026-12-29', organization_id: ORG },
      { product_external_id: 'e2', stock: 3, warehouse_external_id: '002', source_date_to: '2026-12-29', organization_id: ORG },
    ],
  };
  const get = (row, path) => path.split('.').reduce((o, k) => o?.[k], row);
  const makeFrom = (table) => {
    let rows = [...(tables[table] || [])];
    let start = 0, end = undefined, limitN = null, exact = false;
    const q = {
      select(_cols, opts) { if (opts?.count === 'exact') exact = true; return q; },
      eq(col, val) { rows = rows.filter((r) => get(r, col) === val); return q; },
      in(col, vals) { rows = rows.filter((r) => vals.includes(get(r, col))); return q; },
      order() { return q; },
      range(a, b) { start = a; end = b; return q; },
      limit(n) { limitN = n; return q; },
      maybeSingle: async () => ({ data: rows[0] || null, error: null }),
      then(ok, fail) {
        if (failBook && table === 'bodega_motil_movement_book_v1') return Promise.resolve({ data: null, error: { message: 'book down' } }).then(ok, fail);
        if (failQueue && table === 'warehouse_voucher_stock_reconciliation_queue') return Promise.resolve({ data: null, error: { message: 'queue down' } }).then(ok, fail);
        const sliced = rows.slice(start, end === undefined ? undefined : end + 1);
        const finalRows = limitN === null ? sliced : sliced.slice(0, limitN);
        return Promise.resolve({ data: finalRows, count: exact ? rows.length : null, error: null }).then(ok, fail);
      },
    };
    return q;
  };
  return {
    from(table) { return makeFrom(table); },
    schema(s) { return { from(table) { return makeFrom(`${s}.${table}`); } }; },
  };
}

function loadRoute(db) {
  const source = readFileSync(new URL('../app/api/bodega/motil-autonomy-readiness/route.ts', import.meta.url), 'utf8');
  const out = typescript.transpileModule(source, { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 } });
  const module = { exports: {} };
  const modules = {
    'next/server': { NextResponse: { json: (body, init = {}) => ({ body, status: init.status || 200 }) } },
    '@/lib/api/organization-context': { getOrganizationContext: async () => ({ ok: true, organizationId: ORG, userId: 'u1', supabase: db }) },
    '@/lib/api/module-access': { MODULE_KEYS: { BODEGA_INVENTARIO: 'bodega_inventario' }, requireModuleAccess: async () => ({ authorized: true, organizationId: ORG, user: { id: 'u1' } }) },
    '@/lib/bodega/motil-autonomy-readiness.mjs': { buildMotilAutonomyReadiness, summarizeMotilAutonomyItems },
  };
  runInNewContext(out.outputText, { module, exports: module.exports, require: (n) => { if (!(n in modules)) throw Error(n); return modules[n]; } });
  return module.exports.GET;
}

test('ruta real cruza libro completo, separa alineación Laudus y falla cerrado (503)', async () => {
  const res = await loadRoute(routeMockDb())({});
  assert.equal(res.status, 200);
  assert.equal(res.body.readOnly, true);
  assert.deepEqual(res.body.summary, {
    openedCount: 2, readyCount: 2, bookOutOfSyncCount: 0, verificationUnstableCount: 0, materialsWithPendingQueueCount: 0,
    readyAndLaudusAlignedCount: 1, readyButLaudusDiffersCount: 1,
    laudusAlignedCount: 1, laudusDivergedCount: 1, notInLaudusCount: 0,
  });
  assert.equal(res.body.authority.laudusFormalAuthority, true);
  assert.equal(res.body.pilotRules.weekend_authorizations, true);

  assert.equal((await loadRoute(routeMockDb({ failBook: true }))({})).status, 503);
  assert.equal((await loadRoute(routeMockDb({ failQueue: true }))({})).status, 503);
});


test('verificación en sándwich descarta falso descuadre por carrera concurrente pero mantiene descuadre persistente', async () => {
  // Carrera: saldo real ya es 8 (apertura 10 + entrega -2), pero la primera lectura completa del libro
  // devolvió solo la apertura 10. El sandwich posterior con saldo estable confirma libro = 8.
  const raceRes = await loadRoute(makeRaceOrPersistentDb('race'))({});
  assert.equal(raceRes.status, 200);
  assert.equal(raceRes.body.summary.bookOutOfSyncCount, 0);
  assert.equal(raceRes.body.summary.readyCount, 1);
  assert.equal(raceRes.body.items[0].bookSum, '8');

  // Descuadre persistente (saldo 4 estable vs libro 10 en todas las lecturas): sigue siendo book_out_of_sync.
  const persistentRes = await loadRoute(makeRaceOrPersistentDb('persistent'))({});
  assert.equal(persistentRes.status, 200);
  assert.equal(persistentRes.body.summary.bookOutOfSyncCount, 1);
  assert.equal(persistentRes.body.items[0].status, 'book_out_of_sync');
});

function makeRaceOrPersistentDb(mode) {
  const ORG_ID = ORG;
  const tables = {
    warehouses: [{ id: 'wh002', code: '002', organization_id: ORG_ID }],
    bodega_motil_pilot_stock_v1: [{ canonical_product_id: 'px', stock_id: 'sx', product_code: 'PX', product_name: 'X', unit_of_measure: 'UND', warehouse_id: 'wh002', organization_id: ORG_ID }],
    warehouse_stock: [{ id: 'sx', canonical_product_id: 'px', quantity_on_hand: mode === 'race' ? '8' : '4', quantity_reserved: '0', warehouse_id: 'wh002', organization_id: ORG_ID }],
    bodega_motil_movement_book_v1: mode === 'race'
      ? [
          { stock_id: 'sx', movement_kind: 'opening', quantity_delta: '10', posting_state: 'posted', warehouse_id: 'wh002', organization_id: ORG_ID },
          { stock_id: 'sx', movement_kind: 'delivery', quantity_delta: '-2', posting_state: 'posted', warehouse_id: 'wh002', organization_id: ORG_ID },
        ]
      : [{ stock_id: 'sx', movement_kind: 'opening', quantity_delta: '10', posting_state: 'posted', warehouse_id: 'wh002', organization_id: ORG_ID }],
    warehouse_voucher_stock_reconciliation_queue: [],
    bodega_stock_authority_cutovers: [],
    warehouse_voucher_settings: [{ enabled: true, deliveries_enabled: true, weekend_authorizations: true, organization_id: ORG_ID }],
    'integration.laudus_products': [],
    'integration.laudus_product_stock': [],
  };
  let bookCalls = 0;
  const get = (row, path) => path.split('.').reduce((o, k) => o?.[k], row);
  const makeFrom = (table) => {
    let rows = [...(tables[table] || [])];
    let start = 0, end = undefined, limitN = null, exact = false;
    const q = {
      select(_cols, opts) { if (opts?.count === 'exact') exact = true; return q; },
      eq(col, val) { rows = rows.filter((r) => get(r, col) === val); return q; },
      in(col, vals) { rows = rows.filter((r) => vals.includes(get(r, col))); return q; },
      order() { return q; },
      range(a, b) { start = a; end = b; return q; },
      limit(n) { limitN = n; return q; },
      maybeSingle: async () => ({ data: rows[0] || null, error: null }),
      then(ok, fail) {
        let out = rows;
        if (table === 'bodega_motil_movement_book_v1') {
          bookCalls += 1;
          if (mode === 'race' && bookCalls === 1) out = rows.filter((r) => r.movement_kind === 'opening');
        }
        const sliced = out.slice(start, end === undefined ? undefined : end + 1);
        const finalRows = limitN === null ? sliced : sliced.slice(0, limitN);
        return Promise.resolve({ data: finalRows, count: exact ? out.length : null, error: null }).then(ok, fail);
      },
    };
    return q;
  };
  return { from: (t) => makeFrom(t), schema: (s) => ({ from: (t) => makeFrom(`${s}.${t}`) }) };
}

test('revalidación conserva detección de posiciones duplicadas en warehouse_stock', async () => {
  const db = makeMultiOrDuplicateDb({ duplicate: true, raceFirstBook: false, count: 1 });
  const res = await loadRoute(db)({});
  assert.equal(res.status, 200);
  assert.equal(res.body.summary.bookOutOfSyncCount, 1);
  assert.equal(res.body.summary.readyCount, 0);
  const dup = res.body.items.find((i) => i.canonicalProductId === 'p0');
  assert.equal(dup.status, 'book_out_of_sync');
  assert.equal(dup.uniqueStockOk, false);
});

test('revalidación por lotes evalúa solo los productos de cada lote (>100 ítems en carrera inicial)', async () => {
  const db = makeMultiOrDuplicateDb({ duplicate: false, raceFirstBook: true, count: 105 });
  const res = await loadRoute(db)({});
  assert.equal(res.status, 200);
  assert.equal(res.body.summary.openedCount, 105);
  assert.equal(res.body.summary.readyCount, 105);
  assert.equal(res.body.summary.bookOutOfSyncCount, 0);
});

function makeMultiOrDuplicateDb({ duplicate, raceFirstBook, count }) {
  const ORG_ID = ORG;
  const warehouses = [{ id: 'wh002', code: '002', organization_id: ORG_ID }];
  const bodega_motil_pilot_stock_v1 = [];
  const warehouse_stock = [];
  const bodega_motil_movement_book_v1 = [];
  for (let i = 0; i < count; i += 1) {
    const pid = `p${i}`;
    const sid = `s${i}`;
    bodega_motil_pilot_stock_v1.push({ canonical_product_id: pid, stock_id: sid, product_code: `C${i}`, product_name: `Prod ${i}`, unit_of_measure: 'UND', warehouse_id: 'wh002', organization_id: ORG_ID });
    // Real current stock is 2 (opening 1 + receipt 1); first full book read omits the receipt row.
    warehouse_stock.push({ id: sid, canonical_product_id: pid, quantity_on_hand: '2', quantity_reserved: '0', warehouse_id: 'wh002', organization_id: ORG_ID });
    bodega_motil_movement_book_v1.push(
      { stock_id: sid, movement_kind: 'opening', quantity_delta: '1', posting_state: 'posted', warehouse_id: 'wh002', organization_id: ORG_ID },
      { stock_id: sid, movement_kind: 'receipt', quantity_delta: '1', posting_state: 'posted', warehouse_id: 'wh002', organization_id: ORG_ID },
    );
    if (duplicate) {
      warehouse_stock.push({ id: `${sid}b`, canonical_product_id: pid, quantity_on_hand: '2', quantity_reserved: '0', warehouse_id: 'wh002', organization_id: ORG_ID });
    }
  }
  const tables = {
    warehouses,
    bodega_motil_pilot_stock_v1,
    warehouse_stock,
    bodega_motil_movement_book_v1,
    warehouse_voucher_stock_reconciliation_queue: [],
    bodega_stock_authority_cutovers: [],
    warehouse_voucher_settings: [{ enabled: true, deliveries_enabled: true, weekend_authorizations: true, organization_id: ORG_ID }],
    'integration.laudus_products': [],
    'integration.laudus_product_stock': [],
  };
  let bookCalls = 0;
  const get = (row, path) => path.split('.').reduce((o, k) => o?.[k], row);
  const makeFrom = (table) => {
    let rows = [...(tables[table] || [])];
    let start = 0, end = undefined, limitN = null, exact = false;
    const q = {
      select(_cols, opts) { if (opts?.count === 'exact') exact = true; return q; },
      eq(col, val) { rows = rows.filter((r) => get(r, col) === val); return q; },
      in(col, vals) { rows = rows.filter((r) => vals.includes(get(r, col))); return q; },
      order() { return q; },
      range(a, b) { start = a; end = b; return q; },
      limit(n) { limitN = n; return q; },
      maybeSingle: async () => ({ data: rows[0] || null, error: null }),
      then(ok, fail) {
        let out = rows;
        if (table === 'bodega_motil_movement_book_v1') {
          bookCalls += 1;
          if (raceFirstBook && bookCalls === 1) out = rows.filter((r) => r.movement_kind === 'opening');
        }
        const sliced = out.slice(start, end === undefined ? undefined : end + 1);
        const finalRows = limitN === null ? sliced : sliced.slice(0, limitN);
        return Promise.resolve({ data: finalRows, count: exact ? out.length : null, error: null }).then(ok, fail);
      },
    };
    return q;
  };
  return { from: (t) => makeFrom(t), schema: (s) => ({ from: (t) => makeFrom(`${s}.${t}`) }) };
}

test('página y enlace de navegación integrados en modo solo lectura', () => {
  const layout = readFileSync(new URL('../app/dashboard/bodega/layout.tsx', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../app/dashboard/bodega/autonomia-motil/page.tsx', import.meta.url), 'utf8');
  assert.match(layout, /\/dashboard\/bodega\/autonomia-motil/);
  assert.match(page, /motil-autonomy-readiness/);
  assert.match(page, /motil_book_out_of_sync/);
  assert.doesNotMatch(page, /method:\s*['"]POST/);
});
