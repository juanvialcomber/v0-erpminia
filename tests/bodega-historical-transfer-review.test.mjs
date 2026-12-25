import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {parseTransferSheets,classifyTransferRows,strictQuantity} from '../lib/bodega/historical-transfer-review.mjs';
const cells=arr=>arr.map(v=>({v}));
const sheet=(data,extra={})=>({name:'Hoja1',matrix:data.map(cells),...extra});
const catalog=[{id:'p',normalized_sku:'CORREA0113',unit:'Unidad'}];
const warehouses=[{id:'a',code:'001',name:'Bodega Santiago'},{id:'b',code:'002',name:'Bodega Central'}];
test('explicit source fields retain sheet and row, candidate is not stock',()=>{
 const p=parseTransferSheets([sheet([['TRASLADO'],['Código','Cantidad','Origen','Destino','Unidad','Fecha','Folio'],['CORREA0113',2,'001','002','Unidad','25/12/2026','12']])],'santiago.xlsx');
 const c=classifyTransferRows(p,catalog,warehouses);
 assert.equal(c.rows[0].row,3);assert.equal(c.rows[0].sheet,'Hoja1');assert.equal(c.rows[0].canonicalProductId,'p');assert.equal(c.rows[0].state,'structured_candidate');assert.equal(c.status,'classified');assert.equal(c.rows[0].quantity,2);
});
test('folder and filename do not assign warehouse, quantity formula and ambiguous numeric values do not become movements',()=>{
 assert.equal(strictQuantity({v:12,f:'A1+B2'}),null);assert.equal(strictQuantity({v:'1.234'}),null);assert.equal(strictQuantity({v:'1,234'}),null);assert.equal(strictQuantity({v:'0'}),null);assert.equal(strictQuantity({v:'12,5'}),12.5);
 const p=parseTransferSheets([sheet([['Código','Cantidad'],['CORREA0113',1]])],'JDM.xlsx');
 const c=classifyTransferRows(p,catalog,warehouses);
 assert.equal(c.rows[0].origin,null);assert.equal(c.rows[0].destination,null);assert.equal(c.rows[0].originWarehouseCode,null);assert.equal(c.rows[0].destinationWarehouseCode,null);assert.equal(c.status,'review_required');
 assert.ok(c.rows[0].originHint);assert.ok(c.rows[0].destinationHint);
});
test('duplicate SKU, hidden sheet, invalid date and incomplete sheet block automatic structure',()=>{
 const p=parseTransferSheets([sheet([['SKU','Cantidad','Origen','Destino','Unidad','Fecha','Folio'],['CORREA0113',2,'001','002','Unidad','31/02/2026','12']],{hidden:true,truncated:true})],'x.xlsx');
 const c=classifyTransferRows(p,[...catalog,{...catalog[0],id:'other'}],warehouses);
 assert.equal(c.rows[0].canonicalProductId,null);assert.ok(c.rows[0].reasons.includes('date_format_unverified'));assert.ok(c.rows[0].reasons.includes('hidden_source'));assert.ok(c.warnings.length);assert.equal(c.status,'review_required');
});
test('unknown or ambiguous header is visible instead of dropping a workbook as successful',()=>{
 for(const matrix of [[['Nada'],['A']],[['SKU','Cantidad','Cant'],['X',1,2]]]){
   const p=parseTransferSheets([sheet(matrix)],'x.xlsx');assert.equal(p.rows.length,0);assert.ok(p.warnings.some(w=>w.startsWith('header_not_verified')));assert.equal(classifyTransferRows(p,catalog,warehouses).status,'review_required');
 }
});
test('stage migration has RLS, only backend grants, unique receipts and no writes to source or stock',async()=>{
 const db=new PGlite();
 try{
  await db.exec("create role anon;create role authenticated;create role service_role;create schema canonical;create table public.document_intake_items(id uuid primary key);create table canonical.products(organization_id uuid,id uuid,product_code text,unit text,is_active boolean,validation_status text);");
  const sql=readFileSync('supabase/migrations/20261225174400_motil_bodega_transfer_review_stage.sql','utf8');await db.exec(sql);
  const {rows}=await db.query("select relrowsecurity,has_table_privilege('anon',oid,'SELECT') anon_read,has_table_privilege('authenticated',oid,'SELECT') auth_read,has_table_privilege('service_role',oid,'SELECT') service_read,has_table_privilege('service_role',oid,'DELETE') service_delete from pg_class where oid='public.bodega_transfer_document_review_stage'::regclass");
  assert.deepEqual(rows[0],{relrowsecurity:true,anon_read:false,auth_read:false,service_read:true,service_delete:false});
  assert.doesNotMatch(sql,/insert into public\.(warehouse_stock|stock_transfers|bodega_movements|document_intake_items)/i);
 }finally{await db.close();}
});
test('bounded cron reads only seeded, hash-verified originals and writes only staging; detailed access uses existing admin gate',()=>{
 const cron=readFileSync('app/api/cron/bodega-transfer-document-review/route.ts','utf8'),api=readFileSync('app/api/bodega/historical-transfers/route.ts','utf8');
 assert.match(cron,/secret.length<24/);assert.match(cron,/VERCEL_ENV!=='production'/);assert.match(cron,/createHash\('sha256'\)/);
 assert.match(cron,/eq\('organization_id',org\)\.eq\('id',stage.intake_item_id\)/);
 assert.match(cron,/\.eq\('lease_token',token\)/);assert.match(cron,/\.lt\('attempts',2\)/);
 assert.doesNotMatch(cron,/from\('(warehouse_stock|stock_transfers|bodega_movements)'\)|LaudusClient/);
 assert.match(api,/requireModuleAccess/);assert.match(api,/requireAdmin/);assert.match(api,/requested&&!canInspect/);
 assert.match(api,/documents:canInspect\?records:\[\]/);
});
