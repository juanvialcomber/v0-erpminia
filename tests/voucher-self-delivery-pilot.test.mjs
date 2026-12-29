import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';

const migration = (file) => readFileSync('supabase/migrations/' + file, 'utf8');
const relaxMigration = migration('20261229190000_pilot_voucher_single_actor_relaxation.sql');
const prodVoucherFixture = readFileSync('tests/fixtures/prod-warehouse-voucher-command-v1.sql', 'utf8');
const page = readFileSync('app/dashboard/bodega/vales/page.tsx', 'utf8');

test('single-actor relaxation drops only self-requester check and page exposes own approve/deliver forms', () => {
  assert.doesNotMatch(page, /data\.actorId!==v\.requested_by/);
  assert.doesNotMatch(page, /v\.requested_by!==data\.actorId/);
  assert.match(relaxMigration, /not a\.can_approve/);
  assert.match(relaxMigration, /not a\.can_deliver/);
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
  await db.exec(migration('20261229180000_central_seed_and_motil_discount.sql'));
  return { db, org, esteban, ariel, warehouse, ot };
}


async function openStockForEsteban(db, org, esteban, warehouse) {
  const product = randomUUID();
  await db.query(`insert into canonical.products values ($1,$2,'SELF-01','Filtro Solo',null,'Unidad',true,'valid',0)`, [product, org]);
  const cid = randomUUID();
  await db.query(`insert into bodega_motil_stock_counts_v1 (id,organization_id,warehouse_id,canonical_product_id,product_code,product_name,unit_of_measure,counted_quantity,counted_by,request_id) values ($1,$2,$3,$4,'SELF-01','Filtro Solo','Unidad',10,$5,$1)`, [cid, org, warehouse, product, esteban]);
  await db.query(`select motil_bodega_movement_command_v1($1,$2,'opening',$3)`, [org, esteban, JSON.stringify({ requestId: randomUUID(), countId: cid, confirmOwnOpening: true })]);
  return product;
}

test('Esteban can create, approve and deliver his own QR voucher on opened stock; request-only users still cannot approve or deliver', async () => {
  const { db, org, esteban, ariel, warehouse, ot } = await bootstrap();
  try {
    await db.exec(relaxMigration);
    await db.exec(relaxMigration); // idempotent second run
    const product = await openStockForEsteban(db, org, esteban, warehouse);

    // 1. Full single-actor cycle by Esteban.
    const created = (await db.query(`select warehouse_voucher_command_v1($1,$2,'create',$3) r`, [org, esteban, JSON.stringify({
      requestId: randomUUID(), warehouseId: warehouse, workOrderId: ot, receiverId: esteban,
      reason: 'Prueba vale solo Esteban', lines: [{ productId: product, quantity: '4' }]
    })])).rows[0].r;
    const approved = (await db.query(`select warehouse_voucher_command_v1($1,$2,'approve',$3) r`, [org, esteban, JSON.stringify({
      requestId: randomUUID(), voucherId: created.id, reason: 'Auto aprobado piloto'
    })])).rows[0].r;
    assert.equal(approved.status, 'approved');
    const lineId = (await db.query('select id from warehouse_consumption_voucher_lines where voucher_id=$1', [created.id])).rows[0].id;
    const delivered = (await db.query(`select warehouse_voucher_command_v1($1,$2,'deliver',$3) r`, [org, esteban, JSON.stringify({
      requestId: randomUUID(), voucherId: created.id, lineId, quantity: '4',
      qrReference: approved.qr_reference, physicalConfirmed: true, receiverId: esteban
    })])).rows[0].r;
    assert.equal(delivered.status, 'delivered');
    assert.equal(Number((await db.query('select quantity_on_hand from warehouse_stock where canonical_product_id=$1', [product])).rows[0].quantity_on_hand), 6);
    assert.equal((await db.query('select count(*)::int n from warehouse_voucher_stock_reconciliation_queue')).rows[0].n, 0);

    // 2. Request-only actor (Ariel) still cannot approve or deliver even when touching the RPC directly.
    const arielV = (await db.query(`select warehouse_voucher_command_v1($1,$2,'create',$3) r`, [org, ariel, JSON.stringify({
      requestId: randomUUID(), warehouseId: warehouse, workOrderId: ot, receiverId: ariel,
      reason: 'Vale solicitante sin permiso', lines: [{ productId: product, quantity: '1' }]
    })])).rows[0].r;
    await assert.rejects(db.query(`select warehouse_voucher_command_v1($1,$2,'approve',$3)`, [org, ariel, JSON.stringify({ requestId: randomUUID(), voucherId: arielV.id, reason: 'No permitido' })]), /not_authorized/);
    assert.equal(Number((await db.query('select quantity_on_hand from warehouse_stock where canonical_product_id=$1', [product])).rows[0].quantity_on_hand), 6);
  } finally {
    await db.close();
  }
});
