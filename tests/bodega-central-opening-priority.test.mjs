import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {countReceiptState} from '../lib/bodega/central-opening-receipts.mjs';
const sql=readFileSync(new URL('../supabase/migrations/20261225155600_motil_central_opening_priority.sql',import.meta.url),'utf8');
test('first batch admits exact Central positive candidates below catalog minimum, and scopes count evidence',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon; create role authenticated; create role service_role; create schema canonical;
   create table canonical.products(organization_id text,id text,family text,minimum_stock numeric,unit text);
   create table public.bodega_central_stock_canonicalization_preview_v1(organization_id text,warehouse_id text,canonical_product_id text,sku text,description text,unit_of_measure text,source_quantity numeric,source_cutoff timestamptz,source_synced_at timestamptz,canonicalization_state text,authority_state text,source_identity_count int,source_position_count int,has_negative_position boolean,has_fractional_position boolean);
   create table public.bodega_motil_stock_count_queue_v1(id text,organization_id text,warehouse_id text,canonical_product_id text,counted_quantity numeric,counted_at timestamptz,decision text,evidence_reference text,evidence_storage_path text);
   insert into canonical.products values ('org','a','EPP',10,'Unidad'),('org','b','Filtro',8,'kg'),('org','c','Sondaje',1,'Unidad'),('org','d','Repuesto',10,'Unidad'),('org','e','Repuesto',10,'Unidad'),('other','a','EPP',15,'Unidad');
   insert into public.bodega_central_stock_canonicalization_preview_v1 select 'org','central',id,id,id,'Unidad',4,'2026-12-25','2026-12-25','candidate_assign_zero_row','laudus_primary',1,1,false,false from canonical.products where organization_id='org';
   update public.bodega_central_stock_canonicalization_preview_v1 set canonicalization_state='review_stale_source' where canonical_product_id='d';
   insert into public.bodega_motil_stock_count_queue_v1 values ('1','org','central','a',3,'2026-12-24','approved_for_opening','pasillo 1','secret/path'),('2','org','peumo','a',10,'2026-12-26','approved_for_opening','other','other'),('3','other','central','a',10,'2026-12-26','approved_for_opening','other','other'),('4','org','central','e',4,'2026-12-26',null,'pasillo 2',null);
  `);
  await db.exec(sql);
  const rows=(await db.query('select canonical_product_id,family,source_cutoff from public.bodega_central_opening_priority_service_v1 order by canonical_product_id')).rows;
  assert.deepEqual(rows.map(r=>[r.canonical_product_id,r.family]),[['a','epp'],['e','repuesto']]);
  const receipts=(await db.query("select * from public.bodega_central_opening_receipts_service_v1 where organization_id='org' and warehouse_id='central' order by canonical_product_id")).rows;
  assert.equal(receipts.length,2);assert.equal(receipts[0].has_reference,true);assert.equal(receipts[0].has_photo,true);assert.equal(receipts[1].has_photo,false);
  assert.equal('evidence_storage_path' in receipts[0],false);
  const dateRow={source_cutoff:'2026-12-25T00:00:00Z'};
  assert.equal(countReceiptState(dateRow,{...receipts[0],counted_at:'2026-12-24T00:00:00Z'}),'historical_count');
  assert.equal(countReceiptState(dateRow,{...receipts[1],counted_at:'2026-12-26T00:00:00Z'}),'count_recorded');
  assert.equal(countReceiptState(dateRow,undefined),'pending_count');
  assert.equal(countReceiptState(dateRow,{...receipts[1],same_timestamp:2}),'review_count');
  assert.equal((await db.query("select has_table_privilege('authenticated','public.bodega_central_opening_priority_service_v1','select') ok")).rows[0].ok,false);
  assert.equal((await db.query("select has_table_privilege('service_role','public.bodega_central_opening_priority_service_v1','select') ok")).rows[0].ok,true);
  assert.equal((await db.query('select count(*) n from public.bodega_motil_stock_count_queue_v1')).rows[0].n,4);
 }finally{await db.close();}
});
test('priority API is scoped read-only; view links existing count and does not disclose evidence path',()=>{
 const api=readFileSync('app/api/bodega/central-opening-priority/route.ts','utf8');
 const ui=readFileSync('components/bodega/central-opening-priority.tsx','utf8');
 assert.match(api,/access.organizationId!==context.organizationId/);
 assert.match(api,/\.eq\('organization_id',org\).eq\('warehouse_id',warehouseId\)/);
 assert.match(api,/items.data.length!==items.count/);
 assert.doesNotMatch(api,/\.(insert|update|upsert|delete|rpc)\(/);
 assert.doesNotMatch(api,/evidence_storage_path|evidence_reference/);
 assert.match(ui,/conteo-motil\?productId=/);
 assert.match(ui,/El mínimo es de catálogo/);
 assert.match(ui,/Un conteo no cambia el stock/);
});
