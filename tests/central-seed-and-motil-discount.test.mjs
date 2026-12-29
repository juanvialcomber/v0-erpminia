import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';

const migration = (file) => readFileSync('supabase/migrations/' + file, 'utf8');
const seedMigration = migration('20261229180000_central_seed_and_motil_discount.sql');
const prodVoucherFixture = readFileSync('tests/fixtures/prod-warehouse-voucher-command-v1.sql', 'utf8');
const route = readFileSync('app/api/bodega/central-seed/route.ts', 'utf8');

test('seed route and migration contracts keep preview read-only and execution head-authorized', () => {
  assert.match(route, /p_mode: 'preview'/);
  assert.match(route, /p_mode: 'execute'/);
  assert.match(route, /UUID\.test\(requestId\)/);
  assert.match(route, /MODULE_KEYS\.BODEGA_INVENTARIO/);
  assert.doesNotMatch(seedMigration, /^insert into public\.warehouse_stock/mi);
  assert.doesNotMatch(seedMigration, /^insert into public\.bodega_motil_stock_counts_v1/mi);
  assert.match(seedMigration, /motil_bodega_can_confirm_own_opening_v1/);
  assert.match(seedMigration, /motil_book_out_of_sync/);
  assert.match(seedMigration, /and public\.motil_voucher_book_consistent_v1\(p_org,v\.warehouse_id,ln\.canonical_product_id,v_stock_id\)/);
});

async function bootstrap() {
  const db = new PGlite();
  const org = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
  const esteban = 'a4616733-3bd1-45dc-8dfd-b483c22fcce1';
  const ariel = '6bc039fa-ac0e-4be8-b4ee-444a13996581';
  const [warehouse, cargo, otherCargo, ot] = Array.from({ length: 4 }, () => randomUUID());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema canonical; create schema auth;
    create table auth.users(id uuid primary key);
    create table public.organizations(id uuid primary key);
    create table public.cargos(id uuid primary key, name text);
    create table public.profiles(id uuid primary key, organization_id uuid, cargo_id uuid, status text);
    create table public.warehouses(id uuid primary key, organization_id uuid, code text);
    create table public.bodega_stock_verifier_assignments(
      id uuid primary key default gen_random_uuid(),
      organization_id uuid, warehouse_id uuid, profile_id uuid, is_active boolean, expires_at timestamptz
    );
    create table public.auth_profile_identity_links(profile_id uuid, auth_user_id uuid, created_at timestamptz default now());
    create table canonical.products(
      id uuid primary key,organization_id uuid,product_code text,name text,description text,unit text,
      is_active boolean, validation_status text, minimum_stock numeric
    );
    create table public.warehouse_stock(
      id uuid primary key default gen_random_uuid(), organization_id uuid, warehouse_id uuid,
      canonical_product_id uuid, part_code text, part_name text, quantity_on_hand numeric(20,6),
      quantity_reserved numeric(20,6), quantity_available numeric(20,6) generated always as (quantity_on_hand-quantity_reserved) stored,
      reorder_level numeric, reorder_quantity numeric, unit_cost numeric, expiry_date timestamptz, created_at timestamptz,updated_at timestamptz
    );
    create table public.stock_movements(
      id uuid primary key default gen_random_uuid(), organization_id uuid,stock_id uuid,movement_type text,
      quantity numeric(20,6),reference_doc text,reference_id uuid,performed_by uuid,reason text,canonical_product_id uuid,
      work_order_id uuid, request_id uuid, request_payload jsonb, created_at timestamptz default now()
    );
    create table public.warehouse_voucher_stock_activation(stock_id uuid primary key,count_id uuid,activated_by uuid,activated_at timestamptz default now());
    create table public.warehouse_voucher_stock_reconciliation_queue(
      id uuid primary key default gen_random_uuid(), organization_id uuid, warehouse_id uuid, stock_id uuid,
      voucher_id uuid, voucher_line_id uuid, canonical_product_id uuid, quantity numeric, unit text,
      source_reconciliation_state text, reconciliation_reason text, status text default 'pending',
      created_by uuid, request_id uuid, created_at timestamptz default now()
    );
    create table public.maintenance_work_orders(
      id uuid primary key, organization_id uuid, canonical_asset_id uuid, status text, work_order_number text, created_by uuid
    );
    create table public.bodega_inventory_operational_service_v1(
      organization_id uuid, canonical_product_id uuid, reconciliation_state text, operational_quantity numeric
    );
    create table public.bodega_central_stock_canonicalization_preview_v1(
      organization_id uuid, canonical_product_id uuid, sku text, description text,
      unit_of_measure text, source_quantity numeric, source_cutoff timestamptz, canonicalization_state text
    );
    create table public.warehouse_voucher_settings(
      organization_id uuid primary key, enabled boolean, deliveries_enabled boolean, weekend_authorizations boolean
    );
    create table public.warehouse_voucher_access(
      organization_id uuid, profile_id uuid, can_request boolean, can_approve boolean, can_deliver boolean, expires_at timestamptz
    );
    create table public.warehouse_consumption_vouchers(
      id uuid primary key default gen_random_uuid(), organization_id uuid, warehouse_id uuid, work_order_id uuid,
      requested_by uuid, receiver_id uuid, reason text, status text default 'pending', decided_by uuid, decided_at timestamptz,
      decision_reason text, request_id uuid, request_payload jsonb, qr_reference uuid default gen_random_uuid(),
      expires_at timestamptz default now() + interval '7 days'
    );
    create table public.warehouse_consumption_voucher_lines(
      id uuid primary key default gen_random_uuid(), voucher_id uuid, canonical_product_id uuid,
      product_code text, product_name text, unit text, quantity numeric(20,6), delivered numeric(20,6) not null default 0
    );
    create table public.warehouse_consumption_voucher_events(
      id uuid primary key default gen_random_uuid(), organization_id uuid, voucher_id uuid, actor_id uuid,
      action text, request_id uuid, payload jsonb, stock_movement_id uuid
    );
    insert into organizations values ('${org}');
    insert into cargos values ('${cargo}','JEFE BODEGA'),('${otherCargo}','JEFE MANTENIMIENTO');
    insert into profiles values ('${esteban}','${org}','${cargo}','active'),('${ariel}','${org}','${otherCargo}','active');
    insert into auth.users values ('${esteban}'),('${ariel}');
    insert into warehouses values ('${warehouse}','${org}','002');
    insert into bodega_stock_verifier_assignments(organization_id,warehouse_id,profile_id,is_active,expires_at) values
      ('${org}','${warehouse}','${esteban}',true,null),('${org}','${warehouse}','${ariel}',true,now()+interval '10 days');
    insert into maintenance_work_orders values ('${ot}','${org}',null,'open','OT-SEED-1','${esteban}');
    insert into warehouse_voucher_settings values ('${org}',true,true,true);
    insert into warehouse_voucher_access values
      ('${org}','${esteban}',true,true,true,'2027-12-31T23:59:59-03:00'),
      ('${org}','${ariel}',true,false,false,'2027-12-31T23:59:59-03:00');
  `);
  await db.exec(migration('20261122200000_motil_native_physical_counts.sql'));
  await db.exec(migration('20261130113000_motil_central_inventory_movement_book_v1.sql'));
  await db.exec(migration('20261217180800_motil_esteban_direct_opening.sql'));
  await db.exec(prodVoucherFixture);
  await db.exec(seedMigration);
  return { db, org, esteban, ariel, warehouse, ot };
}

test('batch seed mirrors >15 Central Laudus candidates via official opening command idempotently', async () => {
  const { db, org, esteban, ariel } = await bootstrap();
  try {
    const ids = [];
    for (let i = 0; i < 21; i++) {
      const pid = randomUUID();
      ids.push(pid);
      const unit = i === 20 ? 'OtraUnidad' : 'Unidad';
      await db.query(`insert into canonical.products values ($1,$2,$3,$4,null,'Unidad',true,'valid',0)`, [pid, org, 'SKU'+i, 'Filtro '+i]);
      await db.query(`insert into bodega_central_stock_canonicalization_preview_v1 values ($1,$2,$3,$4,$5,10,now(),'candidate_create_opening_row')`, [org, pid, 'SKU'+String(i).padStart(3,'0'), 'Filtro '+i, unit]);
    }
    const prev = (await db.query(`select public.motil_seed_central_opening_from_laudus_v1($1,$2,'preview',null,200,null) r`, [org, ariel])).rows[0].r;
    assert.equal(prev.readyCandidates, 20);
    assert.equal(prev.excludedInvalidIdentity, 1);
    assert.equal(prev.batchSize, 20);
    assert.equal((await db.query('select count(*)::int n from bodega_motil_stock_counts_v1')).rows[0].n, 0);

    // Non-head actor (even with verifier assignment) cannot execute.
    await assert.rejects(
      db.query(`select public.motil_seed_central_opening_from_laudus_v1($1,$2,'execute',$3,200,null)`, [org, ariel, randomUUID()]),
      /seed_requires_warehouse_head_confirmation/
    );

    const batchId = randomUUID();
    const exec = (await db.query(`select public.motil_seed_central_opening_from_laudus_v1($1,$2,'execute',$3,200,null) r`, [org, esteban, batchId])).rows[0].r;
    assert.equal(exec.seeded, 20);
    assert.equal(exec.replayed, false);
    assert.equal((await db.query('select count(*)::int n from warehouse_stock')).rows[0].n, 20);
    assert.equal((await db.query("select count(*)::int n from bodega_motil_stock_count_reviews_v1 where decision='approved_for_opening'")).rows[0].n, 20);
    assert.equal((await db.query('select count(*)::int n from warehouse_voucher_stock_activation')).rows[0].n, 20);
    assert.equal((await db.query("select count(*)::int n from bodega_motil_movement_book_v1 where movement_kind='opening' and posting_state='posted'")).rows[0].n, 20);

    // Batch replay returns cached summary and creates no extra rows.
    const replay = (await db.query(`select public.motil_seed_central_opening_from_laudus_v1($1,$2,'execute',$3,200,null) r`, [org, esteban, batchId])).rows[0].r;
    assert.equal(replay.replayed, true);
    assert.equal((await db.query('select count(*)::int n from bodega_motil_stock_counts_v1')).rows[0].n, 20);
    await assert.rejects(
      db.query(`select public.motil_seed_central_opening_from_laudus_v1($1,$2,'execute',$3,201,null)`, [org, esteban, batchId]),
      /seed_batch_idempotency_conflict/
    );

    const p1 = ids[0];
    assert.equal((await db.query(`select public.motil_voucher_book_consistent_v1($1,(select id from warehouses where code='002'),$2,(select id from warehouse_stock where canonical_product_id=$2)) ok`, [org, p1])).rows[0].ok, true);
  } finally {
    await db.close();
  }
});

test('patched production voucher command discounts MOTIL stock without Laudus aligned, protects stock and fails closed on book drift', async () => {
  const { db, org, esteban, ariel, warehouse, ot } = await bootstrap();
  try {
    const p1 = randomUUID(), pNonOpened = randomUUID();
    for (const [pid, code] of [[p1, 'FILTRO-A'], [pNonOpened, 'FILTRO-NO']]) {
      await db.query(`insert into canonical.products values ($1,$2,$3,'Filtro',null,'Unidad',true,'valid',0)`, [pid, org, code]);
      await db.query(`insert into bodega_central_stock_canonicalization_preview_v1 values ($1,$2,$3,'Filtro','Unidad',10,now(),'candidate_create_opening_row')`, [org, pid, code]);
      await db.query(`insert into bodega_inventory_operational_service_v1 values ($1,$2,'laudus_divergent',10)`, [org, pid]);
    }
    const seedRes = (await db.query(`select public.motil_seed_central_opening_from_laudus_v1($1,$2,'execute',$3,50,ARRAY[$4::uuid]) r`, [org, esteban, randomUUID(), p1])).rows[0].r;
    assert.equal(seedRes.seeded, 1);

    async function createApproveDeliver(productId, qty, deliverExtra = {}) {
      const cReq = randomUUID();
      const v = (await db.query(`select warehouse_voucher_command_v1($1,$2,'create',$3) r`, [org, ariel, JSON.stringify({ requestId: cReq, warehouseId: warehouse, workOrderId: ot, receiverId: ariel, reason: 'Consumo prueba', lines: [{ productId, quantity: String(qty) }] })])).rows[0].r;
      const detail = (await db.query(`select (select id from warehouse_consumption_voucher_lines where voucher_id=$1 limit 1) line_id, (select qr_reference from warehouse_consumption_vouchers where id=$1) qr`, [v.id])).rows[0];
      await db.query(`select warehouse_voucher_command_v1($1,$2,'approve',$3)`, [org, esteban, JSON.stringify({ requestId: randomUUID(), voucherId: v.id, reason: 'Aprobado prueba' })]);
      return db.query(`select warehouse_voucher_command_v1($1,$2,'deliver',$3) r`, [org, esteban, JSON.stringify({
        requestId: randomUUID(), voucherId: v.id, lineId: detail.line_id, quantity: String(qty),
        qrReference: detail.qr, physicalConfirmed: 'true', receiverId: ariel, ...deliverExtra
      })]).then(r => ({ delivered: r.rows[0].r, voucherId: v.id }), err => ({ error: String(err.message || err), voucherId: v.id }));
    }

    // 1. Real discount even though Laudus view says laudus_divergent (not aligned) and no ack flag sent.
    const d1 = await createApproveDeliver(p1, 3);
    assert.equal(d1.error, undefined);
    assert.equal(d1.delivered.status, 'delivered');
    assert.equal(Number((await db.query('select quantity_on_hand from warehouse_stock where canonical_product_id=$1', [p1])).rows[0].quantity_on_hand), 7);
    assert.equal((await db.query("select count(*)::int n from bodega_motil_movement_book_v1 where movement_kind='delivery' and posting_state='posted' and quantity_delta=-3")).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int n from warehouse_voucher_stock_reconciliation_queue')).rows[0].n, 0);

    // 2. Insufficient available is still blocked (7 left; try 10).
    const d2 = await createApproveDeliver(p1, 10);
    assert.match(d2.error, /insufficient_available/);
    assert.equal(Number((await db.query('select quantity_on_hand from warehouse_stock where canonical_product_id=$1', [p1])).rows[0].quantity_on_hand), 7);

    // 3. Non-opened product keeps unreconciled queue guardrail (ack required, then queue without touching MOTIL stock).
    const d3 = await createApproveDeliver(pNonOpened, 2);
    assert.match(d3.error, /stock_reconciliation_ack_required/);
    const d4 = await createApproveDeliver(pNonOpened, 2, { unreconciledStockConfirmed: 'true' });
    assert.equal(d4.error, undefined);
    assert.equal((await db.query('select count(*)::int n from warehouse_voucher_stock_reconciliation_queue')).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int n from warehouse_stock where canonical_product_id=$1', [pNonOpened])).rows[0].n, 0);

    // 4. Book drift on an activated MOTIL item fails closed (never delivers into queue silently).
    await db.query('update warehouse_stock set quantity_on_hand=quantity_on_hand+5 where canonical_product_id=$1', [p1]);
    const d5 = await createApproveDeliver(p1, 1);
    assert.match(d5.error, /motil_book_out_of_sync/);
    assert.equal(Number((await db.query('select quantity_on_hand from warehouse_stock where canonical_product_id=$1', [p1])).rows[0].quantity_on_hand), 12);
    assert.equal((await db.query('select count(*)::int n from warehouse_voucher_stock_reconciliation_queue')).rows[0].n, 1);
  } finally {
    await db.close();
  }
});
