import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';import {dirname} from 'node:path';import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb13_lifecycle_fixture',id=()=>crypto.randomUUID(),sql=p=>readFileSync(p,'utf8'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const org=id(),actor=id(),person=id();
const setActor=c=>c.query("SELECT set_config('mb09.actor',$1,false)",[actor]);
const expected=async(c,ot)=>(await c.query("SELECT fixture_lifecycle_expected($1) AS state",[ot])).rows[0].state;
const patch=(c,ot,version,values)=>c.query('SELECT public.motil_patch_work_order_preview_v2($1,$2,$3::jsonb,$4::jsonb) AS data',[org,ot,JSON.stringify(version),JSON.stringify(values)]);
const close=(c,ot)=>c.query('SELECT public.motil_close_work_order_preview_v1($1,$2,$3,0) AS receipt',[org,ot,id()]);
async function seed(c){
 const ot=id(),asset=id(),eid=id();
 await c.query("INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,title,work_type,status,timer_status,actual_duration_hours,total_timer_seconds,total_timer_minutes,scheduled_date) VALUES($1,$2,$3,$4,$5,'Fixture','general','in_progress','idle',1,3600,60,current_date)",[ot,org,actor,person,asset]);
 await c.query("INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES($1,$2,'none',0)",[org,ot]);
 await setActor(c);
 await c.query("SELECT public.motil_commit_work_order_photo_v2($1,$2,$3,$4,'fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct')",[org,ot,eid,org+'/'+ot+'/'+eid+'.jpg']);
 await c.query("SELECT public.motil_declare_fluid_closure_v2($1,$2,false,'not_applicable',NULL,false)",[org,ot]);
 return ot;
}
async function compete(c,first,second){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});await a.connect();await b.connect();
 try{
  for(const x of [a,b])await setActor(x);
  const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');const winner=await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));
  let blocked=false;for(let i=0;i<80;i++){blocked=(await c.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await wait(25);}
  assert.equal(blocked,true);await a.query('COMMIT');return {winner,...await pending};
 }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
test('MB13 lifecycle generic PATCH: actual local PostgreSQL only',async t=>{
 const admin=new pg.Client(config);await admin.connect();let c,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() db,current_setting('data_directory') dir,inet_server_addr() IS NULL local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;c=new pg.Client({...config,database});await c.connect();
  for(const file of [
   'scripts/fixtures/maintenance-close-real-schema.sql','docs/production/sql/maintenance-close-atomic-v2.review.sql',
   'scripts/fixtures/maintenance-close-preview-schema.sql','docs/production/sql/maintenance-fluid-writers-v2.review.sql',
   'docs/production/sql/maintenance-photo-writer-v2.review.sql','docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql','docs/production/sql/maintenance-close-preview-v1.review.sql',
   'scripts/fixtures/maintenance-close-preview-waste-schema.sql','scripts/fixtures/maintenance-close-preview-workshop-schema.sql','scripts/fixtures/maintenance-field-writers-schema.sql',
   'scripts/fixtures/maintenance-support-writers-schema.sql','scripts/fixtures/maintenance-part-writers-schema.sql',
   'docs/production/sql/maintenance-workshop-scope-v2.review.sql','docs/production/sql/maintenance-field-writers-v2.review.sql',
   'scripts/fixtures/maintenance-lifecycle-writers-schema.sql','docs/production/sql/maintenance-lifecycle-writers-v2.review.sql'
  ])await c.query(sql(file));
  await t.test('sequential lifecycle real SQL guards, legitimate writes, audit rollback',async()=>{await c.query(sql('scripts/fixtures/maintenance-lifecycle-writers-cases.sql'));});
  await c.query("INSERT INTO profiles(id,organization_id,role,status) VALUES($1,$2,'tecnico','active')",[actor,org]);
  await c.query("INSERT INTO people(id,organization_id,profile_id,employment_status,full_name) VALUES($1,$2,$3,'active','Fixture technician')",[person,org,actor]);
  // Only isolated fixture readiness; reviewed production capability remains off.
  await c.query("CREATE OR REPLACE FUNCTION public.motil_atomic_close_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS 'SELECT true'");
  await c.query("CREATE OR REPLACE FUNCTION public.motil_lifecycle_preview_ready_v2() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS 'SELECT true'");
  await setActor(c);
  await t.test('service-role scoped evidence edit, receipt row returned',async()=>{
   const ot=await seed(c),v=await expected(c,ot);
   await c.query('SET ROLE service_role');
   try{
    const r=await patch(c,ot,v,{root_cause:'Real evidence'});
    assert.equal(r.rows[0].data.root_cause,'Real evidence');
   }finally{await c.query('RESET ROLE');}
  });
  await t.test('PATCH vs PATCH expected version under shared parent lock',async()=>{
   const ot=await seed(c),v=await expected(c,ot);
   const r=await compete(c,a=>patch(a,ot,v,{root_cause:'Winner'}),b=>patch(b,ot,v,{root_cause:'Loser'}));
   assert.match(r.error?.message??'',/LIFECYCLE_ORDER_CHANGED/);
   assert.equal((await c.query('SELECT root_cause FROM maintenance_work_orders WHERE id=$1',[ot])).rows[0].root_cause,'Winner');
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='work_order_updated'",[ot])).rows[0].n,1);
  });
  await t.test('closure wins, late PATCH rejected and historical snapshot unchanged',async()=>{
   const ot=await seed(c),v=await expected(c,ot);
   const r=await compete(c,a=>close(a,ot),b=>patch(b,ot,v,{root_cause:'Late'}));
   assert.match(r.error?.message??'',/CLOSE_ORDER_NOT_IN_PROGRESS/);
   assert.equal((await c.query('SELECT status,root_cause FROM maintenance_work_orders WHERE id=$1',[ot])).rows[0].status,'completed');
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='work_order_updated'",[ot])).rows[0].n,0);
   assert.equal((await c.query('SELECT count(*)::int n FROM work_order_closure_cost_snapshots WHERE work_order_id=$1',[ot])).rows[0].n,1);
  });
  await t.test('PATCH wins, closure reads new evidence then commits exactly one snapshot',async()=>{
   const ot=await seed(c),v=await expected(c,ot);
   const r=await compete(c,a=>patch(a,ot,v,{root_cause:'Saved first'}),b=>close(b,ot));assert.ifError(r.error);
   const row=(await c.query('SELECT status,root_cause FROM maintenance_work_orders WHERE id=$1',[ot])).rows[0];
   assert.deepEqual(row,{status:'completed',root_cause:'Saved first'});
   const events=(await c.query("SELECT event_type FROM work_order_events WHERE work_order_id=$1 AND event_type IN ('work_order_updated','work_order_closed') ORDER BY id",[ot])).rows;
   assert.deepEqual(events.map(x=>x.event_type),['work_order_updated','work_order_closed']);
  });
 }finally{if(c)await c.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});
