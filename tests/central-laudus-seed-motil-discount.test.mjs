import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';

const migration = (file) => readFileSync('supabase/migrations/' + file, 'utf8');
const seedMigration = migration('20261229180000_central_laudus_mirror_seed_and_motil_discount.sql');
const route = readFileSync('app/api/bodega/central-pilot/laudus-seed/route.ts', 'utf8');

const ORG = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
const ESTEBAN = 'a4616733-3bd1-45dc-8dfd-b483c22fcce1';

test('migration and route contracts: scoped to Laudus warehouse 002, service-only, explicit confirmation', () => {
  assert.match(seedMigration, /where st\.warehouse_external_id = '002'/);
  assert.doesNotMatch(seedMigration, /operational_quantity/);
  assert.doesNotMatch(seedMigration, /bodega_inventory_operational_service_v1/);
  assert.match(seedMigration, /seed_scope_confirmation_required/);
  assert.match(seedMigration, /revoke all on function public\.motil_seed_central_opening_from_laudus_v1\(uuid,uuid,jsonb\)\s+from public, anon, authenticated, service_role/);
  assert.match(seedMigration, /grant execute on function public\.motil_seed_central_opening_from_laudus_v1\(uuid,uuid,jsonb\) to service_role/);
  assert.match(route, /requireModuleAccess\(request, MODULE_KEYS\.BODEGA_INVENTARIO, write\)/);
  assert.match(route, /getContext\(request, true\)/);
  assert.match(route, /body\.confirmed !== true/);
  assert.match(route, /p_actor: context\.userId/);
});

async function fixture() {
  const db = new PGlite();
  const wh002 = randomUUID(), wh001 = randomUUID();
  const cargoJefe = randomUUID(), cargoTec = randomUUID();
  const requester = randomUUID(), receiver = randomUUID(), nonEstebanVerifier = randomUUID();
  const pA = randomUUID(), pB = randomUUID(), pC = randomUUID(), pAmbig = randomUUID(), pZero = randomUUID();
  const extA = 'A-EXT', extB = 'B-EXT', extC = 'C-EXT', extAmb1 = 'AMB-1', extAmb2 = 'AMB-2', extZero = 'Z-EXT';
  const asset = randomUUID(), ot = randomUUID();

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema canonical; create schema auth; create schema integration;
    create table auth.users(id uuid primary key);
    create table public.organizations(id uuid primary key);
    create table public.cargos(id uuid primary key, name text);
    create table public.profiles(id uuid primary key, organization_id uuid, cargo_id uuid, status text);
    create table public.warehouses(id uuid primary key, organization_id uuid, code text);
    create table public.bodega_stock_verifier_assignments(
      id uuid primary key default gen_random_uuid(), organization_id uuid, warehouse_id uuid, profile_id uuid,
      is_active boolean, expires_at timestamptz
    );
    create table public.auth_profile_identity_links(profile_id uuid,auth_user_id uuid,created_at timestamptz default now());
    create table canonical.products(
      id uuid primary key,organization_id uuid,product_code text,name text,description text,unit text,
      is_active boolean, validation_status text, minimum_stock numeric default 0
    );
    create table public.warehouse_stock(
      id uuid primary key default gen_random_uuid(), organization_id uuid, warehouse_id uuid,
      canonical_product_id uuid, part_code text, part_name text, quantity_on_hand numeric(20,6) default 0,
      quantity_reserved numeric(20,6) default 0,
      quantity_available numeric(20,6) generated always as (quantity_on_hand-coalesce(quantity_reserved,0)) stored,
      reorder_level numeric, reorder_quantity numeric, unit_cost numeric, expiry_date timestamptz, created_at timestamptz default now(), updated_at timestamptz
    );
    create table public.stock_movements(
      id uuid primary key default gen_random_uuid(), organization_id uuid,stock_id uuid,movement_type text,
      quantity numeric(20,6),reference_doc text,reference_id uuid,performed_by uuid,reason text,work_order_id uuid,
      canonical_product_id uuid, created_at timestamptz default now()
    );
    create table public.maintenance_work_orders(
      id uuid primary key, organization_id uuid, canonical_asset_id uuid, status text, work_order_number text, created_by uuid
    );
    create table public.work_order_material_requirements(
      id uuid primary key default gen_random_uuid(), organization_id uuid, work_order_id uuid, canonical_product_id uuid,
      quantity_required numeric(20,6) not null, quantity_available numeric(20,6) not null default 0,
      quantity_shortage numeric(20,6) generated always as (greatest(quantity_required-quantity_available,0)) stored,
      status text not null default 'procurement_needed', required_date date, notes text, created_by uuid,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    );
    create table public.work_order_parts(
      id uuid primary key default gen_random_uuid(), organization_id uuid not null, work_order_id uuid not null,
      canonical_asset_id uuid, canonical_product_id uuid not null, warehouse_stock_id uuid,
      quantity_requested numeric(20,6) not null default 0, quantity_reserved numeric(20,6) not null default 0,
      quantity_issued numeric(20,6) not null default 0, quantity_installed numeric(20,6) not null default 0,
      quantity_returned numeric(20,6) not null default 0, unit_cost numeric not null default 0,
      status text not null default 'reserved', notes text, created_by uuid,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now()
    );
    create table integration.laudus_products(
      organization_id uuid, external_id text, sku text, canonical_product_id uuid, reconciliation_status text
    );
    create table integration.laudus_product_stock(
      id uuid primary key default gen_random_uuid(), organization_id uuid, product_external_id text,
      warehouse_external_id text, stock numeric, source_date_to timestamptz, synced_at timestamptz
    );
    create table public.bodega_inventory_operational_service_v1(
      organization_id uuid, canonical_product_id uuid, reconciliation_state text
    );
    insert into organizations values ('${ORG}');
    insert into cargos values ('${cargoJefe}','JEFE BODEGA'),('${cargoTec}','TECNICO');
    insert into profiles values
      ('${ESTEBAN}','${ORG}','${cargoJefe}','active'),
      ('${nonEstebanVerifier}','${ORG}','${cargoJefe}','active'),
      ('${requester}','${ORG}','${cargoTec}','active'),
      ('${receiver}','${ORG}','${cargoTec}','active');
    insert into auth.users values ('${ESTEBAN}'),('${requester}');
    insert into auth_profile_identity_links(profile_id,auth_user_id) values ('${ESTEBAN}','${ESTEBAN}'),('${requester}','${requester}');
    insert into warehouses values ('${wh002}','${ORG}','002'),('${wh001}','${ORG}','001');
    insert into bodega_stock_verifier_assignments(organization_id,warehouse_id,profile_id,is_active,expires_at) values
      ('${ORG}','${wh002}','${ESTEBAN}',true,null),
      ('${ORG}','${wh002}','${nonEstebanVerifier}',true,null);
    insert into canonical.products(id,organization_id,product_code,name,unit,is_active,validation_status,minimum_stock) values
      ('${pA}','${ORG}','FILTRO-A','Filtro A','Unidad',true,'valid',0),
      ('${pB}','${ORG}','REP-B','Repuesto B','Unidad',true,'valid',0),
      ('${pC}','${ORG}','SIN-OPEN-C','No abierto C','Unidad',true,'valid',0),
      ('${pAmbig}','${ORG}','AMB-PROD','Ambiguo','Unidad',true,'valid',0),
      ('${pZero}','${ORG}','ZERO-PROD','Cero','Unidad',true,'valid',0);
    insert into integration.laudus_products values
      ('${ORG}','${extA}','FILTRO-A','${pA}','matched'),
      ('${ORG}','${extB}','REP-B','${pB}','matched'),
      ('${ORG}','${extC}','SIN-OPEN-C','${pC}','matched'),
      ('${ORG}','${extAmb1}','AMB-1','${pAmbig}','matched'),
      ('${ORG}','${extAmb2}','AMB-2','${pAmbig}','matched'),
      ('${ORG}','${extZero}','ZERO-PROD','${pZero}','matched');
    -- Product A has 10 in warehouse 002 and 99 in warehouse 001: seed must take ONLY 10.
    insert into integration.laudus_product_stock(product_external_id,warehouse_external_id,stock,source_date_to,synced_at,organization_id) values
      ('${extA}','002',10,now(),now(),'${ORG}'),
      ('${extA}','001',99,now(),now(),'${ORG}'),
      ('${extB}','002',10,now(),now(),'${ORG}'),
      ('${extC}','002',4,now(),now(),'${ORG}'),
      ('${extAmb1}','002',3,now(),now(),'${ORG}'),
      ('${extAmb2}','002',5,now(),now(),'${ORG}'),
      ('${extZero}','002',0,now(),now(),'${ORG}');
    insert into bodega_inventory_operational_service_v1 values
      ('${ORG}','${pA}','aligned'),('${ORG}','${pB}','aligned'),('${ORG}','${pC}','aligned');
    insert into maintenance_work_orders values ('${ot}','${ORG}','${asset}','open','OT-SEED-1','${requester}');
    insert into work_order_material_requirements(organization_id,work_order_id,canonical_product_id,quantity_required)
      values ('${ORG}','${ot}','${pB}',4);
  `);

  await db.exec(migration('20261122200000_motil_native_physical_counts.sql'));
  await db.exec(migration('20261126143303_warehouse_consumption_vouchers.sql'));
  await db.exec(`
    do $d$ declare f text; p text; begin
      select pg_get_functiondef('public.warehouse_voucher_command_v1(uuid,uuid,text,jsonb)'::regprocedure) into f;
      p := replace(f, 'if q<>trunc(q) then raise exception ''decimal_stock_contract_pending''; end if;', '');
      execute p;
    end $d$;
    insert into warehouse_voucher_settings values ('${ORG}',true,true,true);
    insert into warehouse_voucher_access(organization_id,profile_id,can_request,can_approve,can_deliver,expires_at,source_reference)
      values ('${ORG}','${requester}',true,false,false,now()+interval '30 days','qa'),
             ('${ORG}','${ESTEBAN}',true,true,true,now()+interval '30 days','qa');
  `);
  await db.exec(migration('20261128023000_allow_voucher_delivery_with_unreconciled_stock.sql'));
  await db.exec(migration('20261130113000_motil_central_inventory_movement_book_v1.sql'));
  await db.exec(migration('20261217180800_motil_esteban_direct_opening.sql'));
  await db.exec(migration('20261229170000_pilot_movement_book_ot_coverage_sync.sql'));
  await db.exec(seedMigration);

  const state = { db, wh002, requester, receiver, pA, pB, pC, pAmbig, pZero };
  return state;
}

async function seedCall(db, actor, payload) {
  return (await db.query('select motil_seed_central_opening_from_laudus_v1($1,$2,$3) r', [ORG, actor, JSON.stringify(payload)])).rows[0].r;
}
async function voucherDeliver(db, requester, actor, productId, quantity, extra = {}, rid = randomUUID()) {
  const created = (await db.query('select warehouse_voucher_command_v1($1,$2,$3,$4) r',
    [ORG, requester, 'create', JSON.stringify({ requestId: randomUUID(), warehouseId: (await db.query("select id from warehouses where code='002'")).rows[0].id, workOrderId: (await db.query('select id from maintenance_work_orders limit 1')).rows[0].id, receiverId: (await db.query('select id from profiles where id=$1', [requester])).rows[0].id, reason: 'Prueba descuento MOTIL', lines: [{ productId, quantity: String(quantity) }] })])).rows[0].r;
  const approved = (await db.query('select warehouse_voucher_command_v1($1,$2,$3,$4) r',
    [ORG, actor, 'approve', JSON.stringify({ requestId: randomUUID(), voucherId: created.id, reason: 'Aprobado QA' })])).rows[0].r;
  const line = (await db.query('select id from warehouse_consumption_voucher_lines where voucher_id=$1', [approved.id])).rows[0];
  const payload = {
    requestId: rid, voucherId: approved.id, lineId: line.id, qrReference: approved.qr_reference,
    receiverId: (await db.query('select receiver_id from warehouse_consumption_vouchers where id=$1', [approved.id])).rows[0].receiver_id,
    physicalConfirmed: true, quantity: String(quantity), ...extra,
  };
  await db.query('select warehouse_voucher_command_v1($1,$2,$3,$4)', [ORG, actor, 'deliver', JSON.stringify(payload)]);
}

test('seed preview, execute and MOTIL-first voucher discount work together without Laudus alignment', async () => {
  const { db, requester, pA, pB, pC, pAmbig } = await fixture();
  try {
    // Migration itself changed zero balances and opened zero positions.
    assert.equal(Number((await db.query('select count(*) n from warehouse_stock')).rows[0].n), 0);
    assert.equal(Number((await db.query('select count(*) n from bodega_motil_stock_counts_v1')).rows[0].n), 0);
    assert.equal(Number((await db.query('select count(*) n from bodega_motil_movement_book_v1')).rows[0].n), 0);

    // Service-only grants.
    assert.equal((await db.query("select has_function_privilege('authenticated','motil_seed_central_opening_from_laudus_v1(uuid,uuid,jsonb)','execute') ok")).rows[0].ok, false);
    assert.equal((await db.query("select has_table_privilege('service_role','bodega_central_laudus_mirror_candidates_v1','select') ok")).rows[0].ok, true);

    const preview = await seedCall(db, requester, { mode: 'preview' });
    assert.equal(Number(preview.eligibleCount), 3); // A (10 from 002, not 109), B (10), C (4)
    assert.equal(Number(preview.ambiguousMappingCount), 1);
    assert.equal(Number(preview.nonPositiveCount), 1);
    assert.equal(Number(preview.sample.find((x) => x.canonicalProductId === pA).quantity), 10);

    // Non-Esteban actor and missing scope confirmation are rejected with zero side effects.
    await assert.rejects(() => seedCall(db, requester, { mode: 'execute', requestId: randomUUID(), confirmAll: true }), /not_authorized/);
    await assert.rejects(() => seedCall(db, ESTEBAN, { mode: 'execute', requestId: randomUUID() }), /seed_scope_confirmation_required/);

    // Seed ONLY A and B explicitly (leaves C unopened to test queue fallback).
    const batchId = randomUUID();
    const res = await seedCall(db, ESTEBAN, { mode: 'execute', requestId: batchId, productIds: [pA, pB] });
    assert.equal(res.openedCount, 2);
    assert.equal(res.skippedAmbiguousMapping, 0);

    // Opening created 10 units for A (warehouse 002 only); PR #732 OT trigger reserved 4 of B to active OT.
    const stockA = (await db.query('select * from warehouse_stock where canonical_product_id=$1', [pA])).rows[0];
    const stockB = (await db.query('select * from warehouse_stock where canonical_product_id=$1', [pB])).rows[0];
    assert.equal(Number(stockA.quantity_on_hand), 10);
    assert.equal(Number(stockA.quantity_reserved), 0);
    assert.equal(Number(stockB.quantity_on_hand), 10);
    assert.equal(Number(stockB.quantity_reserved), 4);
    assert.equal(Number((await db.query('select count(*) n from warehouse_voucher_stock_activation')).rows[0].n), 2);

    // Batch re-run is idempotent: skips already opened positions without new movements or balances.
    const res2 = await seedCall(db, ESTEBAN, { mode: 'execute', requestId: randomUUID(), productIds: [pA, pB] });
    assert.equal(res2.openedCount, 0);
    assert.equal(res2.skippedAlreadyOpened, 2);
    assert.equal(Number((await db.query('select count(*) n from stock_movements')).rows[0].n), 2);

    // Laudus diverges from MOTIL -> MOTIL STILL discounts because its own book + opening are verified.
    await db.exec(`update bodega_inventory_operational_service_v1 set reconciliation_state='quantity_mismatch' where canonical_product_id='${pA}'`);
    await voucherDeliver(db, requester, ESTEBAN, pA, '3');
    const stockAAfter = (await db.query('select * from warehouse_stock where canonical_product_id=$1', [pA])).rows[0];
    assert.equal(Number(stockAAfter.quantity_on_hand), 7);
    assert.equal(Number(stockAAfter.quantity_reserved), 0);
    const sumBookA = (await db.query("select sum(quantity_delta) s from bodega_motil_movement_book_v1 where canonical_product_id=$1 and posting_state='posted'", [pA])).rows[0].s;
    assert.equal(Number(sumBookA), 7);

    // Book divergence guard: tamper balance outside book -> no silent discount; goes to pending queue only with ack.
    await db.exec(`update warehouse_stock set quantity_on_hand=99 where canonical_product_id='${pA}'`);
    await assert.rejects(() => voucherDeliver(db, requester, ESTEBAN, pA, '1'), /stock_reconciliation_ack_required/);
    await voucherDeliver(db, requester, ESTEBAN, pA, '1', { unreconciledStockConfirmed: true });
    assert.equal(Number((await db.query('select quantity_on_hand q from warehouse_stock where canonical_product_id=$1', [pA])).rows[0].q), 99);
    const queued = (await db.query('select reconciliation_reason from warehouse_voucher_stock_reconciliation_queue order by created_at desc limit 1')).rows[0];
    assert.equal(queued.reconciliation_reason, 'motil_opening_or_book_unverified');

    // Non-opened item C stays on current queue rules and never discounts automatically.
    await assert.rejects(() => voucherDeliver(db, requester, ESTEBAN, pC, '1'), /stock_reconciliation_ack_required/);
    assert.ok(pAmbig && pB);
  } finally {
    await db.close();
  }
});

test('insufficient_available still blocks MOTIL-first discount below reserved OT stock', async () => {
  const { db, requester, pB } = await fixture();
  try {
    await seedCall(db, ESTEBAN, { mode: 'execute', requestId: randomUUID(), productIds: [pB] });
    // B has 10 on hand, 4 reserved to OT -> 6 free. Delivering 7 must fail without partial changes.
    await assert.rejects(() => voucherDeliver(db, requester, ESTEBAN, pB, '7'), /insufficient_available/);
    const s = (await db.query('select * from warehouse_stock where canonical_product_id=$1', [pB])).rows[0];
    assert.equal(Number(s.quantity_on_hand), 10);
    assert.equal(Number(s.quantity_reserved), 4);
  } finally {
    await db.close();
  }
});
