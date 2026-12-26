import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';
// Disposable CI PostgreSQL only. No production URL, credentials or operational data.
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||
  !/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||
  process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||
  !process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!socket||!statSync(socket).isDirectory())
  throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb12_material_fixture_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const sql=path=>readFileSync(path,'utf8');
const scope='scripts/fixtures/maintenance-material-writers-mb12-';
const review='docs/production/sql/maintenance-material-writers-v2.review.sql';
const sigs=['issue_available_materials_to_work_order_v2(uuid,uuid)','issue_work_order_part(uuid,uuid,integer,text)','reserve_available_materials_to_work_order_v1(uuid,uuid)','warehouse_voucher_command_v1(uuid,uuid,text,jsonb)','refresh_work_order_supply_need(uuid)','release_work_order_material_reservations_v1(uuid,uuid,uuid)'];
const f=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=f(1),actor=f(11),approver=f(12),auth=f(21),warehouse=f(31),product=f(41),stock=f(51);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function initClient(c){
 await c.connect();
 await c.query("SET statement_timeout='12000ms'");
 await c.query("SELECT set_config('fixture.actor',$1,false),set_config('fixture.auth',$2,false)",[actor,auth]);
}
async function compete(inspector,first,second){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});
 await initClient(a);await initClient(b);
 try{
  const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');
  const winner=await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));
  let blocked=false;
  for(let i=0;i<80;i++){
   blocked=(await inspector.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;
   if(blocked)break;
   await sleep(25);
  }
  await a.query('COMMIT');
  const result=await pending;
  assert.equal(blocked,true,'candidate writer did not wait on the same OT parent lock');
  return {winner,...result};
 }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
const terminal=(c,order)=>c.query("UPDATE public.maintenance_work_orders SET status='completed' WHERE id=$1",[order]);
async function seed(c,n,needs=true){
 const order=f(n);
 await c.query("INSERT INTO maintenance_work_orders(id,organization_id,canonical_asset_id,status,created_by,priority,scheduled_date) VALUES($1,$2,$3,'open',$4,'medium','2026-12-25')",[order,org,f(61),actor]);
 if(needs)await c.query("INSERT INTO work_order_material_requirements(organization_id,work_order_id,canonical_asset_id,canonical_product_id,quantity_required) VALUES($1,$2,$3,$4,1)",[org,order,f(61),product]);
 return order;
}
const reserve=(c,order)=>c.query('SELECT public.reserve_available_materials_to_work_order_v1($1,$2) AS v',[org,order]);
const issue=(c,order)=>c.query('SELECT public.issue_work_order_part($1,$2,1,NULL) AS v',[order,stock]);
const bulk=(c,order)=>c.query('SELECT public.issue_available_materials_to_work_order_v2($1,$2) AS v',[org,order]);
const refresh=(c,order)=>c.query('SELECT public.refresh_work_order_supply_need($1) AS v',[order]);
const release=(c,order)=>c.query('SELECT public.release_work_order_material_reservations_v1($1,$2,$3) AS v',[org,order,product]);
const voucher=(c,who,action,payload)=>c.query('SELECT public.warehouse_voucher_command_v1($1,$2,$3,$4::jsonb) AS v',[org,who,action,payload]).then(r=>r.rows[0].v);
const createPayload=(order,n)=>({requestId:f(n),warehouseId:warehouse,workOrderId:order,receiverId:actor,reason:'race fixture',lines:[{productId:product,quantity:'1'}]});
test('MB-12 six material writer review candidates on disposable PostgreSQL fixture',async t=>{
 const admin=new pg.Client(config);await admin.connect();let db,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;
  db=new pg.Client({...config,database});await initClient(db);
  await db.query(sql(scope+'schema.sql'));
  const sections=(sql(review).match(/CREATE OR REPLACE FUNCTION[\s\S]*?\$function\$;/g)||[]).filter(s=>/^CREATE OR REPLACE FUNCTION public\.(issue_available_materials_to_work_order_v2|issue_work_order_part|reserve_available_materials_to_work_order_v1|warehouse_voucher_command_v1|refresh_work_order_supply_need|release_work_order_material_reservations_v1)\(/.test(s));
  assert.equal(sections.length,6);await db.query(sections.join('\n'));
  const grants=sigs.map(x=>'public.'+x).join(',');
  await db.query('REVOKE ALL ON FUNCTION '+grants+' FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION '+grants+' TO service_role;');
  await t.test('exact six service-role-only ACLs',async()=>{
   for(const sig of sigs){
    const r=(await db.query("SELECT has_function_privilege('service_role',$1,'EXECUTE') AS service,has_function_privilege('authenticated',$1,'EXECUTE') AS authenticated,has_function_privilege('anon',$1,'EXECUTE') AS anon",['public.'+sig])).rows[0];
    assert.deepEqual(r,{service:true,authenticated:false,anon:false});
   }
  });
  const scenarioNames=['prestart direct issue and cost/actor/tenant guards','legacy issued reservation double-count and replay','bulk issue replay does not duplicate movement or issue event','terminal projection/release and frozen receipt','stock/part/event rollback','decimal aligned voucher delivery and terminal exact replay','unreconciled stock acknowledgement queues exactly once','terminal voucher cancellation cleanup'];
  const cases=sql(scope+'cases.sql').match(/DO \$\$[\s\S]*?\nEND \$\$;/g)||[];assert.equal(cases.length,scenarioNames.length);
  for(let i=0;i<cases.length;i++)await t.test(scenarioNames[i],async()=>{await db.query(cases[i]);});
  await t.test('real service_role invokes SECURITY DEFINER with fixture actor',async()=>{
   await db.query('SET ROLE service_role');
   try{await issue(db,f(108));}finally{await db.query('RESET ROLE');}
   assert.equal((await db.query('SELECT count(*)::int AS n FROM stock_movements WHERE work_order_id=$1 AND performed_by=$2',[f(108),auth])).rows[0].n,1);
  });
  for(const [name,write,pattern] of [
   ['direct issue',issue,/no admite nuevas entregas/],
   ['bulk issue',bulk,/no admite nuevas entregas/],
   ['reserve',reserve,/no admite nuevas reservas/]
  ])await t.test('terminal parent wins - '+name,async()=>{
   const order=await seed(db,120+['direct issue','bulk issue','reserve'].indexOf(name));
   const initial=(await db.query('SELECT quantity_on_hand,quantity_reserved FROM warehouse_stock WHERE id=$1',[stock])).rows[0];
   const r=await compete(db,a=>terminal(a,order),b=>write(b,order));
   assert.match(r.error?.message??'',pattern);
   assert.deepEqual((await db.query('SELECT quantity_on_hand,quantity_reserved FROM warehouse_stock WHERE id=$1',[stock])).rows[0],initial);
   assert.equal((await db.query('SELECT count(*)::int n FROM work_order_parts WHERE work_order_id=$1',[order])).rows[0].n,0);
  });
  await t.test('terminal parent wins - refresh derives coverage without reserving',async()=>{
   const order=await seed(db,123);
   const r=await compete(db,a=>terminal(a,order),b=>refresh(b,order));assert.ok(r.value);
   const row=(await db.query('SELECT quantity_available::int available,quantity_shortage::int shortage FROM work_order_material_requirements WHERE work_order_id=$1',[order])).rows[0];assert.deepEqual(row,{available:0,shortage:1});
   assert.equal((await db.query('SELECT count(*)::int n FROM work_order_parts WHERE work_order_id=$1',[order])).rows[0].n,0);
  });
  await t.test('terminal parent wins - release remains allowed and exact',async()=>{
   const order=await seed(db,124);await reserve(db,order);
   const r=await compete(db,a=>terminal(a,order),b=>release(b,order));assert.ok(r.value);assert.equal(r.value.rows[0].v,1);
   assert.equal((await release(db,order)).rows[0].v,0);
  });
  await t.test('terminal parent wins - voucher create fails; exact replay and cancellation still allowed',async()=>{
   const order=await seed(db,125,false),p=createPayload(order,401),v=await voucher(db,actor,'create',p);
   const r=await compete(db,a=>terminal(a,order),b=>voucher(b,actor,'create',createPayload(order,402)));assert.match(r.error?.message??'',/invalid_work_order/);
   assert.equal((await voucher(db,actor,'create',p)).id,v.id);
   assert.equal((await voucher(db,actor,'cancel',{requestId:f(403),voucherId:v.id})).status,'cancelled');
  });
  await t.test('terminal parent wins - approved voucher cannot deliver fresh stock',async()=>{
   const order=await seed(db,126,false),v=await voucher(db,actor,'create',createPayload(order,404));
   await voucher(db,approver,'approve',{requestId:f(405),voucherId:v.id,reason:'race approved'});
   const line=(await db.query('SELECT id FROM warehouse_consumption_voucher_lines WHERE voucher_id=$1',[v.id])).rows[0].id;
   const payload={requestId:f(406),voucherId:v.id,lineId:line,qrReference:v.qr_reference,receiverId:actor,physicalConfirmed:true,quantity:'1'};
   const initial=(await db.query('SELECT quantity_on_hand,quantity_reserved FROM warehouse_stock WHERE id=$1',[stock])).rows[0];
   const r=await compete(db,a=>terminal(a,order),b=>voucher(b,approver,'deliver',payload));assert.match(r.error?.message??'',/invalid_work_order/);
   assert.deepEqual((await db.query('SELECT quantity_on_hand,quantity_reserved FROM warehouse_stock WHERE id=$1',[stock])).rows[0],initial);
   assert.equal((await db.query('SELECT delivered::int n FROM warehouse_consumption_voucher_lines WHERE id=$1',[line])).rows[0].n,0);
  });
  await t.test('writer wins - close observes issued part after waiting for parent',async()=>{
   const order=await seed(db,127,false);
   const r=await compete(db,a=>issue(a,order),async b=>{
    await terminal(b,order);
    return b.query('SELECT sum(quantity_issued)::int n FROM work_order_parts WHERE work_order_id=$1',[order]);
   });
   assert.ok(r.value);assert.equal(r.value.rows[0].n,1);
  });
 }finally{if(db)await db.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});
