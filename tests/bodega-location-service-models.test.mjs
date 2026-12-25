import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const migration=readFileSync('supabase/migrations/20261225171800_motil_bodega_location_service_read_models.sql','utf8');
test('service-only Bodega views preserve raw warehouse rows, derive warehouse code, and expose no private payload',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create schema integration;
   create table integration.laudus_product_stock(organization_id text,product_external_id text,warehouse_external_id text,lot text,stock numeric,source_date_to date,source_payload jsonb);
   create table integration.laudus_products(organization_id text,external_id text,canonical_product_id text,sku text,description text,unit_of_measure text,inventory_eligibility text,reconciliation_status text,source_payload jsonb);
   create table integration.laudus_product_kardex(id int,organization_id text,product_external_id text,movement_external_id text,movement_date date,movement_type text,description text,quantity numeric,resulting_stock numeric,synced_at timestamptz,source_payload jsonb);
   insert into integration.laudus_product_stock values ('org','10','002','',5,'2026-12-25','{}'),('org','10','003','X',-2,'2026-12-25','{}'),('other','10','003','Y',-99,'2026-12-25','{}');
   insert into integration.laudus_products values ('org','10','a','SKU','Part','Unidad','eligible','matched','{"internal":"private"}');
   insert into integration.laudus_product_kardex values (1,'org','10','a','2026-12-25','out','salida',-2,-2,now(),'{"warehouseId":"003","private":"raw"}'),(2,'org','10','b','2026-12-24','in','entrada',5,5,now(),'{"warehouseId":"002"}');
   grant usage on schema integration to service_role;
   grant select on all tables in schema integration to service_role;
  `);
  await db.exec(migration);
  const names=['motil_bodega_stock_positions_service_v1','motil_bodega_product_identity_service_v1','motil_bodega_kardex_service_v1'];
  for(const name of names){
   const {rows}=await db.query(`select has_table_privilege('service_role','public.${name}','SELECT') s,has_table_privilege('anon','public.${name}','SELECT') a,has_table_privilege('authenticated','public.${name}','SELECT') u,has_table_privilege('service_role','public.${name}','UPDATE') w,(select reloptions from pg_class where oid='public.${name}'::regclass) opts`);
   assert.equal(rows[0].s,true);assert.equal(rows[0].a,false);assert.equal(rows[0].u,false);assert.equal(rows[0].w,false);assert.ok(rows[0].opts.includes('security_invoker=true'));
  }
  await db.exec('set role service_role');
  const positions=(await db.query("select * from public.motil_bodega_stock_positions_service_v1 where organization_id='org' order by warehouse_external_id")).rows;
  assert.deepEqual(positions.map(r=>[r.warehouse_external_id,r.stock]),[['002','5'],['003','-2']]);
  const k=(await db.query("select * from public.motil_bodega_kardex_service_v1 where organization_id='org' and product_external_id='10' and warehouse_code='003'")).rows;
  assert.equal(k.length,1);assert.equal(k[0].warehouse_code,'003');assert.equal(k[0].resulting_stock,'-2');
  for(const r of [...positions,...k,(await db.query('select * from public.motil_bodega_product_identity_service_v1')).rows[0]]) assert.equal('source_payload' in r,false);
 } finally{await db.close();}
});
test('route never queries the unexposed integration schema and preserves tenant/warehouse filters',()=>{
 const route=readFileSync('app/api/bodega/location-evidence/route.ts','utf8');
 assert.doesNotMatch(route,/\.schema\('integration'\)/);
 assert.match(route,/\.from\('motil_bodega_stock_positions_service_v1'\)/);
 assert.match(route,/\.eq\('organization_id',org\)\.eq\('product_external_id',productId\)\.eq\('warehouse_external_id',warehouse\)/);
 assert.match(route,/query=query\.eq\('warehouse_code',warehouse\)/);
 assert.doesNotMatch(route,/\.(insert|update|upsert|delete|rpc)\(/);
});
