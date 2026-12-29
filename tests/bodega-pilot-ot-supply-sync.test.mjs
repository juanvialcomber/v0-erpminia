import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';

const migration = (file) => readFileSync('supabase/migrations/' + file, 'utf8');
const syncMigration = migration('20261229170000_pilot_movement_book_ot_coverage_sync.sql');
const route = readFileSync('app/api/bodega/movement-book/route.ts', 'utf8');
const page = readFileSync('app/dashboard/bodega/movimientos/page.tsx', 'utf8');
const doc = readFileSync('docs/bodega-piloto-ot-revision-2026-12-29.md', 'utf8');

test('migration does not touch verifier assignments, stock balances or book rows by itself and UI/route expose verifier expiry', () => {
  assert.doesNotMatch(syncMigration, /insert into public\.bodega_stock_verifier_assignments/i);
  assert.doesNotMatch(syncMigration, /update public\.bodega_stock_verifier_assignments/i);
  assert.doesNotMatch(syncMigration, /insert into public\.bodega_motil_movement_book_v1/i);
  assert.match(syncMigration, /after insert on public\.bodega_motil_movement_book_v1/i);
  assert.match(route, /verifierExpiresAt: verifierInfo\.expiresAt/);
  assert.match(route, /canPost: canWrite/);
  assert.match(route, /!\(await canPost\(context, warehouse\.id\)\)\.allowed/);
  assert.match(page, /verifierExpiresAt/);
  assert.match(page, /Permiso de verificador:/);
  assert.match(doc, /31d493d1-de78-43f2-859b-8d71953ebf12/);
  assert.match(doc, /2027-01-01T03:00:00Z/);
  assert.match(doc, /Volkswagen Amarok 2024 – STWK-87/);
});

test('pilot book opening, receipt and partial coverage reserve only free Central (002) stock to active OTs idempotently', async () => {
  const db = new PGlite();
  const org = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
  const esteban = 'a4616733-3bd1-45dc-8dfd-b483c22fcce1';
  const ariel = '6bc039fa-ac0e-4be8-b4ee-444a13996581';
  const [warehouse, whOther, cargo, otherCargo, product] = Array.from({ length: 5 }, () => randomUUID());
  const [asset1, asset2, asset3, otActive, otClosed, otActive2, otActive3, c1] = Array.from({ length: 8 }, () => randomUUID());
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema canonical; create schema auth;
      create table auth.users(id uuid primary key);
      create table public.organizations(id uuid primary key);
      create table public.cargos(id uuid primary key, name text);
      create table public.profiles(id uuid primary key, organization_id uuid, cargo_id uuid, status text);
      create table public.warehouses(id uuid primary key, organization_id uuid, code text);
      create table public.bodega_stock_verifier_assignments(
        organization_id uuid, warehouse_id uuid, profile_id uuid, is_active boolean, expires_at timestamptz
      );
      create table public.auth_profile_identity_links(profile_id uuid,auth_user_id uuid,created_at timestamptz default now());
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
        created_at timestamptz default now()
      );
      create table public.warehouse_voucher_stock_activation(stock_id uuid primary key,count_id uuid,activated_by uuid,activated_at timestamptz default now());
      create table public.warehouse_voucher_stock_reconciliation_queue(
        id uuid primary key, organization_id uuid, warehouse_id uuid, stock_id uuid, canonical_product_id uuid,
        quantity numeric, unit text, voucher_id uuid, reconciliation_reason text, created_by uuid, request_id uuid
      );
      create table public.maintenance_work_orders(
        id uuid primary key, organization_id uuid, canonical_asset_id uuid, status text, work_order_number text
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
      insert into organizations values ('${org}');
      insert into cargos values ('${cargo}','JEFE BODEGA'),('${otherCargo}','JEFE MANTENIMIENTO');
      insert into profiles values ('${esteban}','${org}','${cargo}','active'),('${ariel}','${org}','${otherCargo}','active');
      insert into auth.users values ('${esteban}'),('${ariel}');
      insert into warehouses values ('${warehouse}','${org}','002'),('${whOther}','${org}','999');
      insert into bodega_stock_verifier_assignments values
        ('${org}','${warehouse}','${esteban}',true,null),('${org}','${warehouse}','${ariel}',true,now()+interval '1 day');
      insert into canonical.products values ('${product}','${org}','Filtro0173','Filtro Aceite',null,'Unidad',true,'valid',0);
      insert into maintenance_work_orders values
        ('${otActive}','${org}','${asset1}','open','OT-TEST-OPEN'),
        ('${otClosed}','${org}','${asset1}','completed','OT-TEST-CLOSED'),
        ('${otActive2}','${org}','${asset2}','in_progress','OT-TEST-PROG'),
        ('${otActive3}','${org}','${asset3}','open','OT-TEST-3');
      insert into work_order_material_requirements(organization_id,work_order_id,canonical_product_id,quantity_required)
        values('${org}','${otActive}','${product}',5),('${org}','${otClosed}','${product}',2);
    `);
    await db.exec(migration('20261122200000_motil_native_physical_counts.sql'));
    await db.exec(migration('20261130113000_motil_central_inventory_movement_book_v1.sql'));
    await db.exec(migration('20261217180800_motil_esteban_direct_opening.sql'));
    await db.exec(syncMigration);

    await db.query(`insert into bodega_motil_stock_counts_v1
      (id,organization_id,warehouse_id,canonical_product_id,product_code,product_name,unit_of_measure,counted_quantity,counted_by,request_id,counted_at)
      values ($1,$2,$3,$4,'Filtro0173','Filtro Aceite','Unidad',7,$5,$1,now())`, [c1,org,warehouse,product,esteban]);
    const openReq = randomUUID();
    const first = (await db.query('select motil_bodega_movement_command_v1($1,$2,$3,$4) as r', [org,esteban,'opening',JSON.stringify({requestId:openReq,countId:c1,confirmOwnOpening:true})])).rows[0].r;
    assert.equal(first.movement_kind, 'opening');

    const stock1 = (await db.query('select * from warehouse_stock where warehouse_id=$1',[warehouse])).rows[0];
    assert.equal(Number(stock1.quantity_on_hand), 7);
    assert.equal(Number(stock1.quantity_reserved), 5);
    const reqOpen = (await db.query('select * from work_order_material_requirements where work_order_id=$1',[otActive])).rows[0];
    assert.equal(Number(reqOpen.quantity_available), 5);
    assert.equal(reqOpen.status, 'covered');
    assert.equal(Number(reqOpen.quantity_shortage), 0);
    const reqClosed = (await db.query('select * from work_order_material_requirements where work_order_id=$1',[otClosed])).rows[0];
    assert.equal(Number(reqClosed.quantity_available), 0);
    assert.equal(reqClosed.status, 'procurement_needed');
    const partsAfterOpen = (await db.query('select * from work_order_parts')).rows;
    assert.equal(partsAfterOpen.length, 1);
    assert.equal(partsAfterOpen[0].work_order_id, otActive);
    assert.equal(partsAfterOpen[0].canonical_asset_id, asset1);
    assert.equal(partsAfterOpen[0].created_by, esteban);

    // Idempotent replay of same requestId must not reserve twice nor add rows.
    const replay = (await db.query('select motil_bodega_movement_command_v1($1,$2,$3,$4) as r', [org,esteban,'opening',JSON.stringify({requestId:openReq,countId:c1,confirmOwnOpening:true})])).rows[0].r;
    assert.deepEqual(replay, first);
    assert.equal((await db.query('select count(*)::int as n from work_order_parts')).rows[0].n, 1);

    // Receipt for second active OT reserves 4 of the 5 free units and leaves 1 free.
    await db.query('insert into work_order_material_requirements(organization_id,work_order_id,canonical_product_id,quantity_required) values($1,$2,$3,4)', [org,otActive2,product]);
    await db.query('select motil_bodega_movement_command_v1($1,$2,$3,$4)', [org,esteban,'receipt',JSON.stringify({requestId:randomUUID(),canonicalProductId:product,quantity:'3',reference:'GUIA-TEST-1',reason:'Reposición piloto test'})]);
    const r2 = (await db.query('select * from work_order_material_requirements where work_order_id=$1',[otActive2])).rows[0];
    assert.equal(Number(r2.quantity_available), 4);
    assert.equal(r2.status, 'covered');

    // Partial coverage: third active OT needs 3, only 1 free + receipt 1 = 2 available -> stays procurement_needed with shortage 1.
    await db.query('insert into work_order_material_requirements(organization_id,work_order_id,canonical_product_id,quantity_required) values($1,$2,$3,3)', [org,otActive3,product]);
    await db.query('select motil_bodega_movement_command_v1($1,$2,$3,$4)', [org,esteban,'receipt',JSON.stringify({requestId:randomUUID(),canonicalProductId:product,quantity:'1',reference:'GUIA-TEST-2',reason:'Segunda recepción test'})]);
    const r3 = (await db.query('select * from work_order_material_requirements where work_order_id=$1',[otActive3])).rows[0];
    assert.equal(Number(r3.quantity_available), 2);
    assert.equal(r3.status, 'procurement_needed');
    assert.equal(Number(r3.quantity_shortage), 1);

    // Stock sitting in another warehouse (999) is NEVER touched by pilot sync.
    await db.query('insert into warehouse_stock(organization_id,warehouse_id,canonical_product_id,quantity_on_hand,quantity_reserved) values($1,$2,$3,50,0)', [org,whOther,product]);
    await db.query('select public.motil_sync_pilot_book_to_ot_supply_v1($1,$2,$3)', [org,product,esteban]);
    const otherStock = (await db.query('select * from warehouse_stock where warehouse_id=$1',[whOther])).rows[0];
    assert.equal(Number(otherStock.quantity_reserved), 0);
    assert.equal(Number((await db.query('select quantity_available from work_order_material_requirements where work_order_id=$1',[otActive3])).rows[0].quantity_available), 2);

    // Book rows equal only the 3 real commands (opening + 2 receipts): reservation never spams book or movements.
    assert.equal((await db.query('select count(*)::int as n from bodega_motil_movement_book_v1')).rows[0].n, 3);
  } finally {
    await db.close();
  }
});
