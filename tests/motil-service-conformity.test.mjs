import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {serviceConformityInput,serviceEnrollment,serviceHandoff} from '../lib/procurement/service-conformity.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [org,other,buyer,receiver,finance,cargo,service,uat,material,another,receiptBefore]=[1,2,3,4,5,6,7,8,9,10,11].map(id);
const migration=readFileSync('supabase/migrations/20261218203000_motil_service_conformity_pilot.sql','utf8');

async function fixture(){
 const db=new PGlite();
 await db.exec(`
   create role anon; create role authenticated; create role service_role bypassrls;
   create schema storage;
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
   alter table storage.objects enable row level security;
   grant usage on schema storage to authenticated;
   grant select,insert on storage.objects to authenticated;
   create policy permissive_fixture on storage.objects for all to authenticated using(true) with check(true);
   create table organizations(id uuid primary key);
   create table profiles(id uuid primary key,organization_id uuid,status text,role text,cargo_id uuid);
   create table role_matrix(cargo_id uuid,module_key text,access_level text);
   create table procurement_intake_requests(id uuid primary key,organization_id uuid,requested_by uuid,evidence_scope text,source_type text,source_supply_need_id uuid);
   create table procurement_operational_orders(id uuid primary key,organization_id uuid,intake_request_id uuid,order_number text,status text,issued_at timestamptz);
   create table procurement_operational_order_lines(organization_id uuid,order_id uuid,quantity_received numeric);
   create table procurement_operational_receipts(organization_id uuid,order_id uuid);
   create table procurement_supplier_invoices(id uuid primary key,organization_id uuid,order_id uuid,status text);
   insert into organizations values('${org}'),('${other}');
   insert into profiles values('${buyer}','${org}','active','member','${cargo}'),('${receiver}','${org}','active','member',null),
     ('${finance}','${org}','active','member',null);
   insert into role_matrix values('${cargo}','fin_compras','ED');
   insert into procurement_intake_requests values
     ('${service}','${org}','${receiver}','operational','manual_service',null),('${uat}','${org}','${receiver}','uat','manual_service',null),
     ('${material}','${org}','${receiver}','operational','work_order_shortage','${id(31)}'),
     ('${another}','${org}','${receiver}','operational','manual_service',null),
     ('${receiptBefore}','${org}','${receiver}','operational','manual_service',null);
   insert into procurement_operational_orders
     select id,organization_id,id,case
       when id='${service}' then 'OC-S1'
       when id='${material}' then 'OC-M1'
       when id='${uat}' then 'UAT-01'
       when id='${another}' then 'OC-S2'
       else 'OC-S3' end,'issued',now()-interval '3 days' from procurement_intake_requests;
   insert into procurement_operational_order_lines select organization_id,id,0 from procurement_operational_orders;
   insert into procurement_operational_receipts values('${org}','${receiptBefore}');
   insert into procurement_supplier_invoices values('${id(30)}','${org}','${service}','pending_match');
 `);
 await db.exec(migration);return db;
}
const enroll=(db,who=buyer,number='OC-S1',tenant=org,declared=true)=>db.query('select motil_enroll_service_order_v1($1,$2,$3,$4) id',[tenant,who,number,declared]);
const object=(rid=40)=>[org,service,receiver,id(rid)+'-'+'a'.repeat(64)+'.pdf'].join('/');
const put=(db,rid)=>db.query("insert into storage.objects values('motil-service-actas',$1)",[object(rid)]);
const review=(db,{who=receiver,tenant=org,rid=40,previous=null,outcome='accepted',contractual=false,date=null,path=object(rid),confirmed=true}={})=>
  db.query(`select motil_record_service_conformity_v1($1,$2,$3,$4,$5,$6,coalesce($7::date,(now() at time zone 'America/Santiago')::date),'Evidencia revisada y adjunta',$8,$9,$10) id`,
    [tenant,who,service,id(rid),previous,outcome,date,contractual,path,confirmed]);

test('activating a native service order does not accept materials, UAT, missing or reused orders',async()=>{
 const db=await fixture();
 try {
  assert.equal((await db.query('select count(*)::int n from motil_service_pilot_v1')).rows[0].n,0);
  await assert.rejects(()=>enroll(db,receiver),/service_enrollment_forbidden/);
  await assert.rejects(()=>enroll(db,buyer,'OC-S1',other),/service_enrollment_forbidden/);
  await assert.rejects(()=>enroll(db,buyer,'OC-S1',org,false),/service_declaration_required/);
  await assert.rejects(()=>enroll(db,buyer,'UAT-01'),/service_order_not_unique_or_operational/);
  await assert.rejects(()=>enroll(db,buyer,'OC-M1'),/service_order_not_unique_or_operational/);
  await assert.rejects(()=>enroll(db,buyer,'OC-S3'),/service_order_ineligible/);
  await db.query('update procurement_supplier_invoices set status=$1',['approved']);
  await assert.rejects(()=>enroll(db),/service_order_ineligible/);
  await db.query('update procurement_supplier_invoices set status=$1',['pending_match']);
  assert.equal((await enroll(db)).rows[0].id,service);
  assert.equal((await enroll(db)).rows[0].id,service);
  await assert.rejects(()=>enroll(db,buyer,'OC-S2'),/service_pilot_already_selected/);
  assert.equal((await db.query('select count(*)::int n from motil_service_conformity_v1')).rows[0].n,0);
 }finally{await db.close();}
});

test('receiver saves an exact private PDF with versioned outcomes, never a receipt or approval',async()=>{
 const db=await fixture();
 try {
  await enroll(db);
  await assert.rejects(()=>review(db),/service_evidence_missing/);
  await put(db,40);
  await assert.rejects(()=>review(db,{who:buyer}),/service_receiver_forbidden/);
  await assert.rejects(()=>review(db,{tenant:other}),/service_receiver_forbidden/);
  await assert.rejects(()=>review(db,{confirmed:false}),/service_conformity_invalid/);
  await assert.rejects(()=>review(db,{date:'2999-01-01'}),/service_conformity_invalid/);
  await assert.rejects(()=>review(db,{path:'another/private.pdf'}),/service_conformity_invalid/);
  await assert.rejects(()=>review(db,{outcome:'partial',contractual:true}),/service_conformity_invalid/);
  const first=(await review(db,{outcome:'partial'})).rows[0].id;
  assert.equal((await review(db,{outcome:'partial'})).rows[0].id,first);
  await assert.rejects(()=>review(db),/service_request_conflict/);
  await put(db,41);
  await assert.rejects(()=>review(db,{rid:41}),/service_version_conflict/);
  const observed=(await review(db,{rid:41,previous:first,outcome:'observed',contractual:true})).rows[0].id;
  await put(db,42);
  await review(db,{rid:42,previous:observed});
  assert.deepEqual((await db.query('select outcome,contractual from motil_service_conformity_v1 order by sequence')).rows,
    [{outcome:'partial',contractual:false},{outcome:'observed',contractual:true},{outcome:'accepted',contractual:false}]);
  await assert.rejects(()=>db.query('insert into procurement_operational_receipts values($1,$2)',[org,service]),/service_pilot_requires_separate_flow/);
  await assert.rejects(()=>db.query("update procurement_supplier_invoices set status='approved' where order_id=$1",[service]),/service_pilot_requires_separate_flow/);
  assert.equal((await db.query('select status from procurement_supplier_invoices')).rows[0].status,'pending_match');
  await db.query('insert into procurement_operational_receipts values($1,$2)',[org,material]);
  await db.exec('set role authenticated');
  assert.equal((await db.query('select * from storage.objects')).rows.length,0);
  await assert.rejects(()=>db.query("insert into storage.objects values('motil-service-actas','invented.pdf')"),/row-level security/);
  await assert.rejects(()=>db.query('select * from motil_service_conformity_v1'),/permission denied/);
  await assert.rejects(()=>review(db),/permission denied/);
 }finally{await db.close();}
});

test('acta, partial and contractual states never imply payment authorization',()=>{
 const form=new FormData();
 for(const [key,value] of Object.entries({orderId:service,requestId:id(40),previousId:'',reviewedOn:'2026-12-18',outcome:'partial',
  detail:'Constancia de revisión',contractual:'false',confirmed:'true'}))form.set(key,value);
 assert.equal(serviceConformityInput(form,'2026-12-18')?.outcome,'partial');
 form.set('contractual','true');
 assert.equal(serviceConformityInput(form,'2026-12-18'),null);
 assert.equal(serviceEnrollment({orderNumber:'OC-S1',serviceOnly:false}),null);
 assert.equal(serviceHandoff('observed',true,'Área solicitante').owner,'Legal');
 assert.equal(serviceHandoff('observed',false,'Área solicitante').owner,'Área solicitante');
 assert.match(serviceHandoff('accepted',false,'Área solicitante').detail,/no está habilitada/);
 const route=readFileSync('app/api/gerencia/traspasos/conformidad/route.ts','utf8');
 assert.match(route,/legal&&latest\.data\?\.outcome==='observed'&&latest\.data\?\.contractual===true/);
 assert.match(route,/Content-Disposition':'attachment/);
 assert.match(route,/upsert:false/);
 assert.doesNotMatch(route,/warehouse_stock|createSignedUrl|approve_supplier_invoice|record_supplier_payment/);
});
