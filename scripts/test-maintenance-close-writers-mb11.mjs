import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';

// Disposable CI PostgreSQL only. No production URL, credentials or operational data.
// This validates candidate writers and the API transport on a disposable PostgreSQL fixture.
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||
  !/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||
  process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||
  !process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())
  throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb11_writer_fixture';
const sql=path=>readFileSync(path,'utf8');
const org=crypto.randomUUID(),actor=crypto.randomUUID(),person=crypto.randomUUID(),cargo=crypto.randomUUID();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const setActor=c=>c.query("SELECT set_config('mb09.actor',$1,false)",[actor]);
const close=(c,order,request=crypto.randomUUID())=>c.query('SELECT public.motil_close_work_order_preview_v1($1,$2,$3,0) AS receipt',[org,order,request]);
async function seed(db){
 const order=crypto.randomUUID(),asset=crypto.randomUUID(),eid=crypto.randomUUID();
 await db.query("INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours) VALUES($1,$2,$3,$4,$5,'general','in_progress','idle',1)",[order,org,actor,person,asset]);
 await db.query("INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES($1,$2,'none',0)",[org,order]);
 await setActor(db);
 await db.query("SELECT public.motil_commit_work_order_photo_v2($1,$2,$3,$4,'fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct')",[org,order,eid,org+'/'+order+'/'+eid+'.jpg']);
 await db.query("SELECT public.motil_declare_fluid_closure_v2($1,$2,false,'not_applicable',NULL,false)",[org,order]);
 return {order,asset};
}
async function compete(db,first,second){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});await a.connect();await b.connect();
 try{
  for(const c of [a,b])await setActor(c);
  const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');const winner=await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));
  let blocked=false;for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await wait(25);}
  await a.query('COMMIT');const result=await pending;assert.equal(blocked,true,'competing writer did not acquire same parent lock');return {winner,...result};
 }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
const waste=(c,order)=>c.query("SELECT public.motil_record_standalone_waste_v2($1,$2,$3) AS data",[org,order,{waste_code:'used_filter',waste_name:'Fixture',quantity:1,unit:'unit'}]);
const labor=(c,order)=>c.query("SELECT public.motil_field_action_preview_v2($1,$2,$3,'labor','in_progress',NULL,clock_timestamp()-interval '1 hour',clock_timestamp())",[org,order,person]);
test('MB-11 remaining closure writers: disposable PostgreSQL and two-session gates',async t=>{
 const admin=new pg.Client(config);await admin.connect();let db,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;db=new pg.Client({...config,database});await db.connect();
  for(const path of [
  'scripts/fixtures/maintenance-close-real-schema.sql','docs/production/sql/maintenance-close-atomic-v2.review.sql',
  'scripts/fixtures/maintenance-close-preview-schema.sql','docs/production/sql/maintenance-fluid-writers-v2.review.sql',
  'docs/production/sql/maintenance-photo-writer-v2.review.sql','docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql','docs/production/sql/maintenance-close-preview-v1.review.sql',
  'scripts/fixtures/maintenance-close-preview-waste-schema.sql','scripts/fixtures/maintenance-close-preview-workshop-schema.sql','scripts/fixtures/maintenance-field-writers-schema.sql',
  'scripts/fixtures/maintenance-support-writers-schema.sql','scripts/fixtures/maintenance-external-writer-schema.sql','scripts/fixtures/maintenance-part-writers-schema.sql',
  'docs/production/sql/maintenance-workshop-scope-v2.review.sql','docs/production/sql/maintenance-waste-writers-v2.review.sql',
  'docs/production/sql/maintenance-field-writers-v2.review.sql','docs/production/sql/maintenance-support-writers-v2.review.sql','docs/production/sql/maintenance-external-writer-v2.review.sql'])await db.query(sql(path));
  // Compile/test the exact install/return subset of nine proposals, without
  // claiming runtime parity for the other six or any purchase receipt function.
  const material=sql('docs/production/sql/maintenance-material-writers-v2.review.sql');
  const sections=(material.match(/CREATE OR REPLACE FUNCTION[\s\S]*?\$function\$;/g)||[]).filter(s=>/^CREATE OR REPLACE FUNCTION public\.(install_work_order_part|return_work_order_part)\(/.test(s));
  assert.equal(sections.length,3);
  await db.query(sections.join('\n'));
  await db.query('REVOKE ALL ON FUNCTION public.install_work_order_part(uuid,uuid,integer,uuid,text,text),public.return_work_order_part(uuid,uuid,integer,uuid,text,text),public.return_work_order_part(uuid,uuid,uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION public.install_work_order_part(uuid,uuid,integer,uuid,text,text),public.return_work_order_part(uuid,uuid,integer,uuid,text,text),public.return_work_order_part(uuid,uuid,uuid,integer,text) TO service_role;');
  await db.query(sql('docs/production/sql/maintenance-execution-part-v2.review.sql'));
  for(const [name,path] of [
    ['workshop role/site and canonical identity','scripts/fixtures/maintenance-close-preview-workshop-cases.sql'],
    ['standalone waste generation, rollback, delegation and terminal logistics','scripts/fixtures/maintenance-close-preview-waste-cases.sql'],
    ['assigned field start/note/generated hours and ED labor rollback','scripts/fixtures/maintenance-field-writers-cases.sql'],
    ['atomic support roster/manual hours and no double count','scripts/fixtures/maintenance-support-writers-cases.sql'],
    ['external cost guard, audit rollback, equal conflict and independent provenance','scripts/fixtures/maintenance-external-writer-cases.sql'],
    ['post-close installation and two return overloads preserve frozen snapshot; path scope and rollback','scripts/fixtures/maintenance-part-writers-cases.sql']
  ])await t.test(name,async()=>{await db.query(sql(path));});
  await db.query("INSERT INTO cargos(id,name) VALUES($1,'Fixture technician')",[cargo]);
  await db.query("INSERT INTO profiles(id,organization_id,role,status,cargo_id) VALUES($1,$2,'tecnico','active',$3)",[actor,org,cargo]);
  await db.query("INSERT INTO people(id,organization_id,profile_id,employment_status,full_name) VALUES($1,$2,$3,'active','Fixture actor')",[person,org,actor]);
  await db.query("INSERT INTO role_matrix(cargo_id,module_key,access_level) VALUES($1,'mant_operaciones','ED')",[cargo]);
  // Fixture only. Real review candidate remains false.
  await db.query("CREATE OR REPLACE FUNCTION public.motil_atomic_close_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS 'SELECT true'");
  await t.test('waste generation wins parent lock, then close rejects changed physical signature',async()=>{
    const {order}=await seed(db);
    const r=await compete(db,a=>waste(a,order),b=>close(b,order));assert.match(r.error?.message??'',/CLOSE_FLUID_DECLARATION_STALE/);
    assert.equal((await db.query('SELECT count(*)::int n FROM maintenance_waste_records WHERE work_order_id=$1',[order])).rows[0].n,1);
  });
  await t.test('close wins, then late standalone waste is rejected with no row',async()=>{
    const {order}=await seed(db);
    const r=await compete(db,a=>close(a,order),b=>waste(b,order));assert.match(r.error?.message??'',/CLOSE_ORDER_NOT_IN_PROGRESS/);
    assert.equal((await db.query('SELECT count(*)::int n FROM maintenance_waste_records WHERE work_order_id=$1',[order])).rows[0].n,0);
  });
  await t.test('field labor wins parent lock before close event; reverse order rejects terminal labor',async()=>{
    const {order}=await seed(db);const r=await compete(db,a=>labor(a,order),b=>close(b,order));assert.ifError(r.error);
    const ev=(await db.query("SELECT event_type FROM work_order_events WHERE work_order_id=$1 AND event_type IN ('labor_logged','work_order_closed') ORDER BY id",[order])).rows;
    assert.deepEqual(ev.map(x=>x.event_type),['labor_logged','work_order_closed']);
    const {order:reverse}=await seed(db);const rr=await compete(db,a=>close(a,reverse),b=>labor(b,reverse));assert.match(rr.error?.message??'',/CLOSE_ORDER_NOT_IN_PROGRESS/);
    assert.equal((await db.query('SELECT count(*)::int n FROM work_order_labor_entries WHERE work_order_id=$1',[reverse])).rows[0].n,0);
  });
  await t.test('close wins parent lock, legitimate later installation keeps immutable cost receipt',async()=>{
    const {order,asset}=await seed(db),part=crypto.randomUUID(),product=crypto.randomUUID(),stock=crypto.randomUUID();
    await db.query("INSERT INTO warehouse_stock(id,organization_id,part_code,part_name,quantity_on_hand,quantity_reserved,unit_cost) VALUES($1,$2,'fixture','Fixture',3,0,12)",[stock,org]);
    await db.query("INSERT INTO work_order_parts(id,organization_id,work_order_id,canonical_asset_id,canonical_product_id,warehouse_stock_id,quantity_requested,quantity_issued,unit_cost,status) VALUES($1,$2,$3,$4,$5,$6,2,2,12,'issued')",[part,org,order,asset,product,stock]);
    const r=await compete(db,a=>close(a,order),b=>b.query("SELECT public.motil_execution_part_preview_v1($1,$2,$3,'install_part',1,NULL)",[org,order,part]));assert.ifError(r.error);
    assert.equal((await db.query('SELECT quantity_installed FROM work_order_parts WHERE id=$1',[part])).rows[0].quantity_installed,1);
    const snapshots=(await db.query('SELECT closure_sequence,total_cost::text FROM work_order_closure_cost_snapshots WHERE work_order_id=$1',[order])).rows;assert.equal(snapshots.length,1);assert.equal(snapshots[0].total_cost,'0');
  });
  await t.test('close wins and external service writer fails closed without late cost',async()=>{
    const {order}=await seed(db);
    const r=await compete(db,a=>close(a,order),b=>b.query("SELECT public.motil_add_external_service_preview_v1($1,$2,'fixture','service',NULL,current_date,10,'approved',NULL)",[org,order]));assert.match(r.error?.message??'',/CLOSE_ORDER_NOT_IN_PROGRESS/);
    assert.equal((await db.query('SELECT count(*)::int n FROM work_order_external_services WHERE work_order_id=$1',[order])).rows[0].n,0);
  });
 }finally{if(db)await db.end();if(created)await admin.query('DROP DATABASE IF EXISTS '+database+' WITH (FORCE)');await admin.end();}
});
