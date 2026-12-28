import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [org,requester,verifier,receiver,warehouse,ot,product,count,asset,cargo,otherOt]=[1,2,3,4,5,6,7,8,9,10,11].map(id);
const migration=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
async function fixture(){
 const db=new PGlite();
 await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema canonical;create schema auth;
 create table auth.users(id uuid primary key);
 create table public.organizations(id uuid primary key);
 create table public.cargos(id uuid primary key,name text);
 create table public.profiles(id uuid primary key,organization_id uuid,cargo_id uuid,status text);
 create table public.warehouses(id uuid primary key,organization_id uuid,code text);
 create table public.bodega_stock_verifier_assignments(organization_id uuid,warehouse_id uuid,profile_id uuid,is_active boolean,expires_at timestamptz);
 create table public.auth_profile_identity_links(profile_id uuid,auth_user_id uuid,created_at timestamptz default now());
 create table canonical.products(id uuid primary key,organization_id uuid,product_code text,name text,description text,unit text,is_active boolean,validation_status text,minimum_stock numeric);
 create table public.warehouse_stock(id uuid primary key default gen_random_uuid(),organization_id uuid,warehouse_id uuid,canonical_product_id uuid,part_code text,part_name text,quantity_on_hand numeric(20,6),quantity_reserved numeric(20,6),quantity_available numeric(20,6) generated always as (quantity_on_hand-quantity_reserved) stored,reorder_level numeric,reorder_quantity numeric,unit_cost numeric,created_at timestamptz,updated_at timestamptz);
 create table public.maintenance_work_orders(id uuid primary key,organization_id uuid,created_by uuid,status text,canonical_asset_id uuid,asset_id uuid);
 create table public.work_order_material_requirements(id uuid primary key,organization_id uuid,work_order_id uuid,canonical_asset_id uuid,canonical_product_id uuid,quantity_required numeric);
 create table public.work_order_parts(id uuid primary key,organization_id uuid,work_order_id uuid,canonical_asset_id uuid,canonical_product_id uuid,quantity_installed numeric,unit_cost numeric);
 create table public.stock_movements(id uuid primary key default gen_random_uuid(),organization_id uuid,stock_id uuid,movement_type text,quantity numeric(20,6),reference_doc text,reference_id uuid,performed_by uuid,reason text,work_order_id uuid,canonical_product_id uuid,canonical_asset_id uuid,created_at timestamptz default now());
 -- Operational view is deliberately separate from the physical stock position,
 -- as in the legacy reconciliation source. Neither writer changes this row.
 create table public.bodega_inventory_operational_service_v1(organization_id uuid,canonical_product_id uuid,reconciliation_state text);
 insert into organizations values('${org}');
 insert into cargos values('${cargo}','JEFE BODEGA');
 insert into profiles values('${requester}','${org}',null,'active'),('${verifier}','${org}','${cargo}','active'),('${receiver}','${org}',null,'active');
 insert into auth.users values('${requester}'),('${verifier}'),('${receiver}');
 insert into warehouses values('${warehouse}','${org}','002');
 insert into bodega_stock_verifier_assignments values('${org}','${warehouse}','${requester}',true,null),('${org}','${warehouse}','${verifier}',true,null);
 insert into canonical.products values('${product}','${org}','FILTRO0169','Filtro sintético',null,'Unidad',true,'valid',0);
 insert into maintenance_work_orders values('${ot}','${org}','${requester}','assigned','${asset}',null),('${otherOt}','${org}','${requester}','assigned','${id(90)}',null);
 insert into work_order_material_requirements values('${id(98)}','${org}','${ot}','${asset}','${product}',1);
 insert into bodega_inventory_operational_service_v1 values('${org}','${product}','aligned');
 `);
 await db.exec(migration('20260824222039_enforce_work_order_material_identity.sql'));
 await db.exec(migration('20261122200000_motil_native_physical_counts.sql'));
 await db.exec(migration('20261126143303_warehouse_consumption_vouchers.sql'));
 // The decimal columns are created at their effective production types above.
 // Same narrow integer-guard replacement as warehouse-vouchers.test.mjs.
 await db.exec(`do $decimal$ declare f text; patched text; begin
  select pg_get_functiondef('public.warehouse_voucher_command_v1(uuid,uuid,text,jsonb)'::regprocedure) into f;
  patched:=replace(f,'if q<>trunc(q) then raise exception ''decimal_stock_contract_pending''; end if;','');
  if patched=f then raise exception 'integer-only decimal guard not found'; end if;execute patched;
 end $decimal$;`);
 await db.exec(migration('20261128023000_allow_voucher_delivery_with_unreconciled_stock.sql'));
 await db.exec(migration('20261130113000_motil_central_inventory_movement_book_v1.sql'));
 await db.exec(migration('20261217180800_motil_esteban_direct_opening.sql'));
 await db.exec(`insert into warehouse_voucher_settings values('${org}',true,true,true);
 insert into warehouse_voucher_access values('${org}','${requester}',true,false,false,now()+interval '1 day','synthetic'),('${org}','${verifier}',true,true,true,now()+interval '1 day','synthetic');`);
 return db;
}
const create=(requestId=id(12),workOrderId=ot,quantity='1')=>({requestId,warehouseId:warehouse,workOrderId,receiverId:receiver,reason:'QA sintética',lines:[{productId:product,quantity}]});
const get=async(db,sql,args=[]) => (await db.query(sql,args)).rows;
const cmd=async(db,actor,action,payload)=> (await get(db,'select warehouse_voucher_command_v1($1,$2,$3,$4) result',[org,actor,action,JSON.stringify(payload)]))[0].result;
const open=(db,payload)=>get(db,'select motil_bodega_movement_command_v1($1,$2,$3,$4) result',[org,verifier,'opening',JSON.stringify(payload)]);
const balance=async db=>Number((await get(db,'select coalesce(sum(quantity_on_hand),0) n from warehouse_stock'))[0].n);
const countOf=async(db,table)=>Number((await get(db,'select count(*) n from '+table))[0].n);
const approve=(db,v,requestId=id(13))=>cmd(db,verifier,'approve',{requestId,voucherId:v.id,reason:'QA aprobada'});
async function delivery(db,v,requestId=id(14),quantity='1'){
 const l=(await get(db,'select id from warehouse_consumption_voucher_lines where voucher_id=$1',[v.id]))[0];
 return {requestId,voucherId:v.id,lineId:l.id,qrReference:v.qr_reference,receiverId:receiver,physicalConfirmed:true,quantity};
}
test('established Central flow opens independently confirmed +1 then exact OT voucher issues -1 once',async()=>{
 const db=await fixture();
 try{
  assert.equal((await get(db,"select to_regclass('public.motil_central_voucher_pilot_status_v1') is null absent"))[0].absent,true);
  const c=create(),v=await cmd(db,requester,'create',c);
  assert.equal((await cmd(db,requester,'create',c)).id,v.id);
  assert.equal(v.work_order_id,ot);assert.equal(v.warehouse_id,warehouse);assert.equal(v.receiver_id,receiver);
  assert.equal(await countOf(db,'warehouse_consumption_vouchers'),1);
  assert.equal(await balance(db),0);assert.equal(await countOf(db,'stock_movements'),0);
  await assert.rejects(()=>cmd(db,requester,'approve',{requestId:id(80),voucherId:v.id,reason:'no self approval'}),/not_authorized/);
  await approve(db,v);assert.equal(await balance(db),0);
  const d=await delivery(db,v);
  await assert.rejects(()=>cmd(db,verifier,'deliver',d),/stock_reconciliation_ack_required/);
  await db.query(`insert into bodega_motil_stock_counts_v1(id,organization_id,warehouse_id,canonical_product_id,product_code,product_name,unit_of_measure,counted_quantity,counted_by,request_id,counted_at)
   values($1,$2,$3,$4,'FILTRO0169','Filtro sintético','Unidad',1,$5,$1,now())`,[count,org,warehouse,product,requester]);
  const opening={requestId:id(15),countId:count,confirmOwnOpening:false};
  await assert.rejects(()=>open(db,opening),/count_not_approved/);
  await db.query("insert into bodega_motil_stock_count_reviews_v1(organization_id,count_id,decision,reviewed_by,review_note) values($1,$2,'approved_for_opening',$3,'Independent QA')",[org,count,verifier]);
  const posted=(await open(db,opening))[0].result;
  assert.equal(Number(posted.balance_after),1);
  assert.deepEqual((await open(db,opening))[0].result,posted);
  assert.equal(await balance(db),1);assert.equal(await countOf(db,'stock_movements'),1);
  await assert.rejects(()=>cmd(db,verifier,'deliver',{...d,qrReference:id(81)}),/invalid_qr_or_state/);
  await assert.rejects(()=>cmd(db,verifier,'deliver',{...d,receiverId:requester}),/physical_confirmation_required/);
  await assert.rejects(()=>cmd(db,verifier,'deliver',{...d,quantity:'2'}),/exceeds_voucher/);
  await assert.rejects(()=>cmd(db,requester,'deliver',d),/not_authorized/);
  await db.exec(`update maintenance_work_orders set status='completed' where id='${ot}'`);
  await assert.rejects(()=>cmd(db,verifier,'deliver',d),/invalid_work_order/);
  await db.exec(`update maintenance_work_orders set status='assigned' where id='${ot}'`);
  assert.equal(await balance(db),1);assert.equal(await countOf(db,'stock_movements'),1);
  const delivered=await cmd(db,verifier,'deliver',d);
  assert.equal(delivered.status,'delivered');
  assert.equal((await cmd(db,verifier,'deliver',d)).id,v.id);
  await assert.rejects(()=>cmd(db,verifier,'deliver',{...d,requestId:id(99)}),/invalid_qr_or_state/);
  assert.equal(await balance(db),0);assert.equal(await countOf(db,'stock_movements'),2);
  const issue=(await get(db,"select * from stock_movements where movement_type='issue'"))[0];
  assert.equal(issue.work_order_id,ot);assert.equal(issue.canonical_asset_id,asset);assert.equal(issue.canonical_product_id,product);assert.equal(issue.reference_id,v.id);assert.equal(Number(issue.quantity),1);
  // Physical delivery is not evidence of installation or an invented cost.
  assert.equal(await countOf(db,'work_order_parts'),0);
  assert.equal((await get(db,'select canonical_product_id from work_order_material_requirements where work_order_id=$1',[ot]))[0].canonical_product_id,issue.canonical_product_id);
  const book=await get(db,'select movement_kind,posting_state,quantity_delta,balance_after,stock_movement_id,reference_id,warehouse_id from bodega_motil_movement_book_v1 order by created_at,id');
  assert.equal(book.length,2);
  const a=book.find(x=>x.movement_kind==='opening'),b=book.find(x=>x.movement_kind==='delivery');
  assert.equal(Number(a.quantity_delta),1);assert.equal(Number(a.balance_after),1);assert.equal(a.posting_state,'posted');
  assert.equal(Number(b.quantity_delta),-1);assert.equal(Number(b.balance_after),0);assert.equal(b.stock_movement_id,issue.id);assert.equal(b.reference_id,v.id);assert.equal(b.warehouse_id,warehouse);
  assert.equal(await countOf(db,'warehouse_voucher_stock_reconciliation_queue'),0);
  assert.equal(Number((await get(db,"select count(*) n from warehouse_consumption_voucher_events where action='deliver'"))[0].n),1);
  assert.equal((await get(db,'select reconciliation_state from bodega_inventory_operational_service_v1'))[0].reconciliation_state,'aligned');
  const next=await cmd(db,requester,'create',create(id(16),otherOt));await approve(db,next,id(17));
  await assert.rejects(async()=>cmd(db,verifier,'deliver',await delivery(db,next,id(18))),/insufficient_available/);
  assert.equal(await balance(db),0);assert.equal(await countOf(db,'stock_movements'),2);
 }finally{await db.close()}
});
test('unreconciled physical handoff queues receipt without posting or reducing balance',async()=>{
 const db=await fixture();try{
  const v=await cmd(db,requester,'create',create());await approve(db,v);
  const d=await delivery(db,v);await assert.rejects(()=>cmd(db,verifier,'deliver',d),/stock_reconciliation_ack_required/);
  const confirmed={...d,unreconciledStockConfirmed:true};await cmd(db,verifier,'deliver',confirmed);await cmd(db,verifier,'deliver',confirmed);
  assert.equal(await balance(db),0);assert.equal(await countOf(db,'stock_movements'),0);
  assert.equal(await countOf(db,'warehouse_voucher_stock_reconciliation_queue'),1);
  const book=await get(db,'select posting_state,quantity_delta,balance_after,reference_id from bodega_motil_movement_book_v1');
  assert.equal(book.length,1);assert.equal(book[0].posting_state,'pending_stock_reconciliation');assert.equal(book[0].balance_after,null);assert.equal(Number(book[0].quantity_delta),0);assert.equal(book[0].reference_id,v.id);
 }finally{await db.close()}
});
