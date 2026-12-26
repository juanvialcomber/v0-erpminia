import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';import {dirname} from 'node:path';import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'|| !/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000},database='motil_mb12_purchase_receipt_fixture';
const id=()=>crypto.randomUUID(),sql=p=>readFileSync(p,'utf8'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const org=id(),actor=id(),otherOrg=id(),otherActor=id(),warehouse=id(),otherWarehouse=id(),product=id();
const setActor=(c,a=actor)=>c.query("SELECT set_config('mb09.actor',$1,false)",[a]);
const n=async(c,table,where,params=[])=>(await c.query('SELECT count(*)::int AS n FROM '+table+' WHERE '+where,params)).rows[0].n;
const line=(lineId,quantity,batch=null,accepted=quantity,rejected='0',expiry=null)=>({purchase_order_line_id:String(lineId),quantity_received:quantity,quantity_accepted:accepted,quantity_rejected:rejected,batch_number:batch,expiry_date:expiry});
const receive=async(c,po,lines,{key=id(),code='002',who=actor,tenant=org}={})=>(await c.query('SELECT public.motil_receive_purchase_order_preview_v2($1,$2,$3::jsonb,$4,$5,$6,NULL,NULL) AS receipt',[tenant,po,JSON.stringify(lines),code,key,who])).rows[0].receipt;
async function seed(c,{linked=true,header=true,closed=false,quantity='10.0000',cost='14',canonicalProduct=product}={}){
 const po=id(),ot=linked?id():null,req=linked?id():null,reqLine=linked?id():null,quote=linked&&header?id():null;
 if(ot)await c.query("INSERT INTO maintenance_work_orders(id,organization_id,created_by,status,timer_status) VALUES($1,$2,$3,$4,'idle')",[ot,org,actor,closed?'completed':'in_progress']);
 if(req){
  await c.query("INSERT INTO canonical.procurement_requests(id,organization_id,request_number,work_order_id,status) VALUES($1,$2,$3,$4,'ordered')",[req,org,req,ot]);
  await c.query("INSERT INTO canonical.procurement_request_lines(id,organization_id,request_id,canonical_product_id,quantity,unit) VALUES($1,$2,$3,$4,$5,'L')",[reqLine,org,req,canonicalProduct,quantity]);
 }
 if(quote)await c.query("INSERT INTO canonical.supplier_quotations(id,organization_id,request_id,quotation_number,status) VALUES($1,$2,$3,$4,'selected')",[quote,org,req,quote]);
 await c.query("INSERT INTO canonical.purchase_orders(id,organization_id,order_number,procurement_request_id,awarded_quotation_id,operational_status,status,currency) VALUES($1,$2,$3,$4,$5,'issued','ordered','CLP')",[po,org,po,header?req:null,quote]);
 const row=(await c.query("INSERT INTO canonical.purchase_order_lines(organization_id,purchase_order_id,order_number,line_number,canonical_product_id,procurement_request_line_id,quantity,quantity_received,unit_cost,product_code,unit) VALUES($1,$2,$3,1,$4,$5,$6,0,$7,'P-001','L') RETURNING id",[org,po,po,canonicalProduct,reqLine,quantity,cost])).rows[0];
 return {po,ot,req,reqLine,lineId:row.id};
}
async function block(c,f,action,mutation){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});await a.connect();await b.connect();
 try{
  for(const x of [a,b])await setActor(x);
  const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');await a.query('SELECT id FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[f.ot]);
  const result=action(b).then(value=>({value}),error=>({error}));
  let blocked=false;for(let i=0;i<80;i++){blocked=(await c.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await wait(25);}
  assert.equal(blocked,true,'receipt must wait on OT');
  // Parent-first proof: PO is still unlocked while reception waits on OT.
  await c.query('BEGIN');await c.query('SELECT id FROM canonical.purchase_orders WHERE id=$1 FOR UPDATE NOWAIT',[f.po]);await c.query('COMMIT');
  if(mutation)await mutation(c);
  await a.query('COMMIT');return await result;
 }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
test('MB12 actual PostgreSQL receipt fixture only',async t=>{
 const admin=new pg.Client(config);await admin.connect();let c,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() db,current_setting('data_directory') dir,inet_server_addr() IS NULL local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;c=new pg.Client({...config,database});await c.connect();
  for(const file of ['scripts/fixtures/maintenance-close-real-schema.sql','scripts/fixtures/maintenance-purchase-receipt-schema.sql','docs/production/sql/maintenance-purchase-receipt-v2.review.sql'])await c.query(sql(file));
  for(const [a,o] of [[actor,org],[otherActor,otherOrg]]){
   await c.query("INSERT INTO profiles(id,organization_id,role,status) VALUES($1,$2,'admin','active')",[a,o]);await c.query('INSERT INTO auth.users VALUES($1)',[a]);
  }
  await setActor(c);
  await c.query("INSERT INTO public.warehouses(id,organization_id,code,status) VALUES($1,$2,'002','active'),($3,$2,'003','active')",[warehouse,org,otherWarehouse]);
  await c.query("INSERT INTO canonical.products(id,organization_id,product_code,name,unit,is_active,validation_status) VALUES($1,$2,'P-001','Fixture','L',true,'valid')",[product,org]);
  await t.test('service-only ACL, exact warehouse and actor/tenant',async()=>{
   assert.equal((await c.query("SELECT has_function_privilege('authenticated','public.motil_receive_purchase_order_preview_v2(uuid,uuid,jsonb,text,uuid,uuid,text,text)','EXECUTE') AS allowed")).rows[0].allowed,false);
   const f=await seed(c);await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'1')],{code:''}),/RECEIPT_INPUT_INVALID/);
   await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'1')],{code:'999'}),/RECEIPT_WAREHOUSE_INVALID/);
   await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'1')],{who:otherActor}),/RECEIPT_ACTOR_DENIED/);
   await setActor(c,otherActor);await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'1')],{who:otherActor,tenant:otherOrg}),/RECEIPT_LINKAGE_INVALID/);
   await setActor(c);
   assert.equal(await n(c,'canonical.goods_receipts','purchase_order_id=$1',[f.po]),0);
  });
  await t.test('decimals, accepted quantities only, weighted cost, exact replay, Central ledger alias and final projection',async()=>{
   const f=await seed(c,{quantity:'1.0000'}),key=id(),stock=id();
   await c.query("INSERT INTO public.warehouse_stock(id,organization_id,warehouse_id,part_code,canonical_product_id,quantity_on_hand,quantity_reserved,unit_cost,batch_number) VALUES($1,$2,$3,'P-001',$4,2,0,10,'LOT-A')",[stock,org,warehouse,product]);
   const lines=[line(f.lineId,'0.300001','LOT-A','0.200001','0.100000')];
   const receipt=await receive(c,f.po,lines,{key});assert.equal(await receive(c,f.po,lines,{key}),receipt);
   assert.equal(await n(c,'canonical.goods_receipts','purchase_order_id=$1',[f.po]),1);
   await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'0.1','LOT-A')],{key}),/RECEIPT_REQUEST_CONFLICT/);
   const balance=(await c.query("SELECT quantity_on_hand,(unit_cost=(2*10+0.200001*14)/(2+0.200001)) AS cost_ok FROM public.warehouse_stock WHERE id=$1",[stock])).rows[0];
   assert.equal(balance.quantity_on_hand,'2.200001');assert.equal(balance.cost_ok,true);
   assert.equal(await n(c,'public.bodega_motil_movement_book_v1',"stock_id=$1 AND movement_kind='receipt' AND quantity_delta=0.200001",[stock]),1);
   assert.equal(await n(c,'public.stock_movements',"stock_id=$1 AND work_order_id IS NULL AND total_cost=2.800014",[stock]),1);
   assert.equal((await c.query('SELECT status FROM public.procurement_operational_orders WHERE id=$1',[f.po])).rows[0].status,'partially_received');
   await receive(c,f.po,[line(f.lineId,'0.699999','LOT-A')]);
   assert.equal((await c.query('SELECT status FROM public.procurement_operational_orders WHERE id=$1',[f.po])).rows[0].status,'received');
   assert.equal(await receive(c,f.po,lines,{key}),receipt);
  });
  await t.test('legacy cross-warehouse batch conflict and same warehouse expiry mismatch fail atomically',async()=>{
   const f=await seed(c);
   await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'1','LOT-A')],{code:'003'}),/RECEIPT_LEGACY_BATCH_CONFLICT/);
   await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'1','LOT-A','1','0','2027-01-01')]),/RECEIPT_STOCK_IDENTITY_AMBIGUOUS/);
   assert.equal(await n(c,'canonical.goods_receipts','purchase_order_id=$1',[f.po]),0);
   assert.equal(await n(c,'public.warehouse_stock',"warehouse_id=$1 AND batch_number='LOT-A'",[otherWarehouse]),0);
  });
  await t.test('no OT and legitimate closed OT receipt; never alters technical state or snapshot',async()=>{
   const f=await seed(c,{linked:false}),r=await receive(c,f.po,[line(f.lineId,'0.000001','OTHER')],{code:'003'});assert.ok(r);
   const g=await seed(c,{closed:true});
   await c.query('INSERT INTO work_order_closure_cost_snapshots(work_order_id,organization_id,total_cost,closure_sequence) VALUES($1,$2,999,1)',[g.ot,org]);
   await receive(c,g.po,[line(g.lineId,'1','CLOSED-ARRIVAL')]);
   assert.equal(await n(c,'maintenance_work_orders',"id=$1 AND status='completed'",[g.ot]),1);
   assert.equal(await n(c,'work_order_closure_cost_snapshots','work_order_id=$1 AND total_cost=999',[g.ot]),1);
  });
  await t.test('same line split batches, exact bounds, no quantity rounding and rollback',async()=>{
   const f=await seed(c,{quantity:'1.0000'});
   await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'0.8','SPLIT-A'),line(f.lineId,'0.3','SPLIT-B')]),/RECEIPT_EXCEEDS_ORDERED/);
   assert.equal(await n(c,'canonical.goods_receipts','purchase_order_id=$1',[f.po]),0);
   assert.equal(await n(c,'public.warehouse_stock',"batch_number IN ('SPLIT-A','SPLIT-B')"),0);
   await assert.rejects(()=>receive(c,f.po,[line(f.lineId,'0.0000001','BAD')]),/RECEIPT_INPUT_INVALID/);
   await receive(c,f.po,[line(f.lineId,'0.4','SPLIT-A'),line(f.lineId,'0.6','SPLIT-B')]);
   assert.equal(await n(c,'public.warehouse_stock',"batch_number IN ('SPLIT-A','SPLIT-B')"),2);
  });
  await t.test('line-only request linkage parent lock; header linkage change rejects after lock',async()=>{
   const f=await seed(c,{header:false});
   const success=await block(c,f,b=>receive(b,f.po,[line(f.lineId,'1','LINE-ONLY')]));
   assert.ok(success.value);assert.equal(success.error,undefined);
   const g=await seed(c),newOT=id();
   await c.query("INSERT INTO maintenance_work_orders(id,organization_id,status) VALUES($1,$2,'in_progress')",[newOT,org]);
   const conflict=await block(c,g,b=>receive(b,g.po,[line(g.lineId,'1','LINK-CHANGE')]),d=>d.query('UPDATE canonical.procurement_requests SET work_order_id=$1 WHERE id=$2',[newOT,g.req]));
   assert.match(conflict.error?.message??'',/RECEIPT_LINKAGE_CHANGED/);
   assert.equal(await n(c,'canonical.goods_receipts','purchase_order_id=$1',[g.po]),0);
  });
 }finally{if(c)await c.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});
