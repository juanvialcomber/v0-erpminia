import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { profileTransferFormat } from '../lib/bodega/historical-transfer-format.mjs';
import { parseTransferSheets, classifyTransferRows } from '../lib/bodega/historical-transfer-review.mjs';
import { PGlite } from '@electric-sql/pglite';

test('profile captures exact label coordinates and distinct quantity meanings without raw cells',()=>{
 const sheet={name:'Check',matrix:[
   ['Nombre privado','private@example.test',555555],
   [{v:'Código SBS'},{v:'Descripción del producto'},{v:'Cantidad solicitada'},{v:'Cantidad despachada'},{v:'Cantidad recibida'},{v:'Stock disponible'},{v:'Juan privado'}],
   ['SKU-PRIVATE','Private description',4,3,2,99,'Secret row'],
 ],usedRows:2100,usedColumns:58,truncated:true,hiddenColumns:[3]};
 const p=profileTransferFormat([sheet]);
 assert.equal(p.sheets[0].role,'check');
 assert.equal(p.sheets[0].usedRows,2100);
 assert.equal(p.sheets[0].usedColumns,58);
 assert.equal(p.sheets[0].candidates[0].row,2);
 assert.deepEqual(p.sheets[0].candidates[0].labels.map(({column,fields})=>({column,fields})),[
   {column:1,fields:['sku']},{column:2,fields:['description']},{column:3,fields:['requested_quantity']},
   {column:4,fields:['issued_quantity']},{column:5,fields:['received_quantity']},{column:6,fields:['balance_quantity']}
 ]);
 assert.equal(p.sheets[0].candidates[0].labels[3].hidden,true);
 assert.doesNotMatch(JSON.stringify(p),/private|555555|Secret row|SKU-PRIVATE|Juan privado/i);
 const original=classifyTransferRows(parseTransferSheets([sheet],'example.xlsx'),[],[]);
 assert.equal(original.status,'review_required');
 assert.equal(original.candidateCount,0);
});

test('bounded profile excludes unknown sheet name, captures duplicate labels and formula provenance',()=>{
 const matrix=Array.from({length:100},()=>Array.from({length:70},()=>({v:'Cant'})));
 matrix[0][0]={v:'Cantidad',f:'A2'};
 const sheets=Array.from({length:22},()=>({name:'PRIVATE NAME',matrix}));
 const p=profileTransferFormat(sheets);
 assert.equal(p.sheets.length,20);
 assert.equal(p.sheetLimitExceeded,true);
 assert.equal(p.sheets[0].role,'other');
 assert.equal(p.sheets[0].scannedRows,80);
 assert.equal(p.sheets[0].candidates.length,4);
 assert.equal(p.sheets[0].candidates[0].labels.length,12);
 assert.equal(p.sheets[0].candidates[0].labels[0].formula,true);
 assert.doesNotMatch(JSON.stringify(p),/PRIVATE NAME/);
 assert.ok(Buffer.byteLength(JSON.stringify(p))<262144);
});

test('profile migration is additive, keeps old receipts null and unauthenticated roles denied',async()=>{
 const db=new PGlite();
 try{
  await db.exec("create role anon;create role authenticated;create role service_role;create schema canonical;create table public.document_intake_items(id uuid primary key);create table canonical.products(organization_id uuid,id uuid,product_code text,unit text,is_active boolean,validation_status text);");
  await db.exec(readFileSync('supabase/migrations/20261225174400_motil_bodega_transfer_review_stage.sql','utf8'));
  await db.exec("insert into public.document_intake_items(id) values ('00000000-0000-4000-8000-000000000001');insert into public.bodega_transfer_document_review_stage(organization_id,intake_item_id,source_sha256,status,attempts,original_name) values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',repeat('a',64),'review_required',1,'existing.xlsx');");
  await db.exec(readFileSync('supabase/migrations/20261225183500_motil_bodega_transfer_format_profile.sql','utf8'));
  const old=await db.query("select status,attempts,format_profile from public.bodega_transfer_document_review_stage");
  assert.deepEqual(old.rows[0],{status:'review_required',attempts:1,format_profile:null});
  const {rows}=await db.query("select relrowsecurity,has_table_privilege('anon',oid,'SELECT') anon_read,has_table_privilege('authenticated',oid,'SELECT') auth_read,has_table_privilege('service_role',oid,'UPDATE') service_update from pg_class where oid='public.bodega_transfer_document_review_stage'::regclass");
  assert.deepEqual(rows[0],{relrowsecurity:true,anon_read:false,auth_read:false,service_update:true});
  const cron=readFileSync('app/api/cron/bodega-transfer-document-review/route.ts','utf8');
  assert.match(cron,/format_profile:result.status==='review_required'\?parsed.formatProfile:null/);
  assert.match(cron,/createHash\('sha256'\)/);
  assert.doesNotMatch(readFileSync('supabase/migrations/20261225183500_motil_bodega_transfer_format_profile.sql','utf8'),/\b(update|insert|delete|grant|drop)\b/i);
 }finally{await db.close();}
});
