import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';

const migration = (file) => readFileSync('supabase/migrations/' + file, 'utf8');
const org = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
const esteban = 'a4616733-3bd1-45dc-8dfd-b483c22fcce1';
const [ariel, warehouse, cargo, otherCargo, product, product2, product3, original, older, latest, blocked, reviewed] = Array.from({ length: 12 }, () => randomUUID());

test('Central direct opening is atomic, restricted to Esteban, and does not authorize adjustments', async () => {
  const db = new PGlite();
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
        reorder_level numeric, reorder_quantity numeric, unit_cost numeric, created_at timestamptz,updated_at timestamptz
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
      insert into organizations values ('${org}');
      insert into cargos values ('${cargo}','JEFE BODEGA'),('${otherCargo}','JEFE DE PLANIFICACIÓN');
      insert into profiles values ('${esteban}','${org}','${cargo}','active'),('${ariel}','${org}','${otherCargo}','active');
      insert into auth.users values ('${esteban}'),('${ariel}');
      insert into warehouses values ('${warehouse}','${org}','002');
      insert into bodega_stock_verifier_assignments values
        ('${org}','${warehouse}','${esteban}',true,null),('${org}','${warehouse}','${ariel}',true,now()+interval '1 day');
      insert into canonical.products values
        ('${product}','${org}','A','Material A',null,'Unidad',true,'valid',0),
        ('${product2}','${org}','B','Material B',null,'Unidad',true,'valid',0),
        ('${product3}','${org}','C','Material C',null,'Unidad',true,'valid',0);
    `);
    await db.exec(migration('20261122200000_motil_native_physical_counts.sql'));
    await db.exec(migration('20261130113000_motil_central_inventory_movement_book_v1.sql'));
    await db.exec(migration('20261217180800_motil_esteban_direct_opening.sql'));

    async function record(id, who, item = product, code = 'A', date = '2026-12-17T17:15Z') {
      await db.query(`insert into bodega_motil_stock_counts_v1
        (id,organization_id,warehouse_id,canonical_product_id,product_code,product_name,unit_of_measure,counted_quantity,counted_by,request_id,counted_at)
        values ($1,$2,$3,$4,$5,'Material','Unidad',7.123456,$6,$1,$7)`, [id,org,warehouse,item,code,who,date]);
    }
    async function review(id, actor, decision = 'approved_for_opening', note = null) {
      await db.query('insert into bodega_motil_stock_count_reviews_v1(organization_id,count_id,decision,reviewed_by,review_note) values($1,$2,$3,$4,$5)', [org,id,decision,actor,note]);
    }
    const post = async (actor, countId, action='opening', confirmed=true, requestId=randomUUID()) => (
      await db.query('select motil_bodega_movement_command_v1($1,$2,$3,$4) as result', [org,actor,action,JSON.stringify({requestId,countId,confirmOwnOpening:confirmed,quantity:'7.123456',reason:'Test physical adjustment'})])
    ).rows[0].result;
    await record(original,esteban);
    await record(older,esteban,product2,'B','2026-12-17T16:00Z');
    await record(latest,ariel,product2,'B','2026-12-17T17:00Z');
    await record(blocked,esteban,product3,'C');
    await review(blocked,ariel,'recount_required','Recount the product');
    await assert.rejects(post(esteban,original,'opening',false), /count_not_approved/);
    await assert.rejects(post(ariel,original), /count_not_approved/);
    await assert.rejects(post(ariel,latest), /count_not_approved/);
    await assert.rejects(post(esteban,older), /latest_count_required/);
    await assert.rejects(post(esteban,blocked), /count_not_approved/);
    await assert.rejects(review(esteban,esteban), /Conteo MOTIL no encontrado/);
    await assert.rejects(review(original,esteban), /segunda persona/);
    await assert.rejects(review(latest,ariel,'approved_for_opening','Confirmación directa de apertura · Jefatura Bodega Central'), /segunda persona/);
    await db.exec(`update bodega_stock_verifier_assignments set expires_at=now()-interval '1 day' where profile_id='${esteban}'`);
    await assert.rejects(post(esteban,original), /not_authorized/);
    await db.exec(`update bodega_stock_verifier_assignments set expires_at=null where profile_id='${esteban}'`);
    assert.equal((await db.query('select count(*) from warehouse_stock')).rows[0].count,0);

    await db.query(`insert into warehouse_stock (organization_id,warehouse_id,canonical_product_id,quantity_on_hand,quantity_reserved)
      values($1,$2,$3,1,0)`, [org,warehouse,product]);
    await assert.rejects(post(esteban,original), /opening_requires_new_zero_position/);
    assert.equal((await db.query('select count(*) from bodega_motil_stock_count_reviews_v1 where count_id=$1',[original])).rows[0].count,0);
    await db.exec('update warehouse_stock set quantity_on_hand=0');
    const request = randomUUID();
    const first = await post(esteban,original,'opening',true,request);
    assert.equal(first.movement_kind,'opening');
    assert.equal(first.actor_profile_id,esteban);
    assert.equal(first.balance_after,7.123456);
    assert.deepEqual(await post(esteban,original,'opening',true,request),first);
    assert.equal((await db.query('select reviewed_by from bodega_motil_stock_count_reviews_v1 where count_id=$1',[original])).rows[0].reviewed_by,esteban);
    await assert.rejects(post(esteban,original,'adjustment'), /count_not_approved/);
    await assert.rejects(post(esteban,original), /count_not_approved/);

    await record(reviewed,ariel,product3,'C','2026-12-17T17:45Z');
    await review(reviewed,esteban);
    assert.equal((await post(ariel,reviewed,'opening',false)).movement_kind,'opening');
    await db.exec('set role authenticated');
    await assert.rejects(post(esteban,original), /permission denied/);
    await db.exec('reset role');
  } finally {
    await db.close();
  }
});
