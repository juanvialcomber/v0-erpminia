import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000},id=()=>crypto.randomUUID();
const database='motil_mb14_preventive_'+id().replaceAll('-','').slice(0,12),sql=p=>readFileSync(p,'utf8'),org=id(),actor=id(),person=id(),cargo=id(),asset=id();
const setActor=c=>c.query("SELECT set_config('fixture.actor',$1,false)",[actor]);
const gen=(c,s,hr=false)=>c.query('SELECT motil_generate_preventive_preview_v1($1,$2,$3,$4,$5) data',[org,s,actor,hr?null:person,hr]).then(r=>r.rows[0].data);
async function competing(db,first,second){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});await a.connect();await b.connect();
 try{
  await setActor(a);await setActor(b);await a.query("SET statement_timeout='12000ms'");await b.query("SET statement_timeout='12000ms'");
  const apid=(await a.query('SELECT pg_backend_pid() pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  await a.query('BEGIN');const winner=await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));let blocked=false;
  for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await new Promise(r=>setTimeout(r,25));}
  await a.query('COMMIT');const result=await pending;assert.equal(blocked,true);return {winner,...result};
 }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
test('MB14 preventive generation on disposable local PostgreSQL',async t=>{
 const admin=new pg.Client(config);await admin.connect();let db,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() db,current_setting('data_directory') dir,inet_server_addr() IS NULL local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;db=new pg.Client({...config,database});await db.connect();
  for(const p of ['scripts/fixtures/maintenance-standard-plan-apply-schema.sql','scripts/fixtures/maintenance-preventive-generation-schema.sql','docs/production/sql/maintenance-standard-plan-apply-v1.review.sql','docs/production/sql/maintenance-preventive-generation-v1.review.sql'])await db.query(sql(p));
  await t.test('readiness, authorization, recurrence, plan and audit atomicity',async()=>{await db.query(sql('scripts/fixtures/maintenance-preventive-generation-cases.sql'));});
  await setActor(db);
  await db.query('INSERT INTO auth.users VALUES($1)',[actor]);
  await db.query("INSERT INTO cargos VALUES($1,'jefe de planificación')",[cargo]);
  await db.query("INSERT INTO profiles(id,organization_id,status,role,cargo_id) VALUES($1,$2,'active','admin',$3)",[actor,org,cargo]);
  await db.query("INSERT INTO people(id,organization_id,employment_status,profile_id,full_name) VALUES($1,$2,'active',$3,'Fixture actor')",[person,org,actor]);
  await db.query("INSERT INTO user_roles VALUES($1,$2,'admin')",[actor,org]);await db.query("INSERT INTO canonical.assets VALUES($1,$2,'Don Jaime')",[asset,org]);
  async function seed(hourly=false){
   const s=id();await db.query("INSERT INTO preventive_maintenance_schedules(id,organization_id,asset_id,canonical_asset_id,task_name,next_scheduled_date,enabled,frequency_hours) VALUES($1,$2,$3,$3,'Fixture',current_date,true,$4)",[s,org,asset,hourly?100:null]);
   if(hourly)await db.query("INSERT INTO preventive_maintenance_hour_status_v1 VALUES($1,$2,'overdue')",[org,s]);return s;
  }
  await t.test('service-role only, canonical application actor required even under definer',async()=>{
   const s=await seed();
   const acl=(await db.query("SELECT has_function_privilege('anon','motil_generate_preventive_preview_v1(uuid,uuid,uuid,uuid,boolean)','EXECUTE') anon,has_function_privilege('authenticated','motil_generate_preventive_preview_v1(uuid,uuid,uuid,uuid,boolean)','EXECUTE') auth,has_table_privilege('service_role','auth.users','SELECT') auth_table")).rows[0];
   assert.deepEqual(acl,{anon:false,auth:false,auth_table:false});
   await db.query('SET ROLE service_role');
   try{const r=await gen(db,s);assert.equal(r.existing,false);const p=await db.query('SELECT motil_propose_schedule_plan_preview_v1($1,$2,$3) id',[org,s,actor]);assert.ok(p.rows[0].id);}
   finally{await db.query('RESET ROLE');}
  });
  await t.test('new same schedule generation races; one pointer, no duplicate recurrence',async()=>{
   const s=await seed();const r=await competing(db,a=>gen(a,s),b=>gen(b,s));
   assert.equal(r.error?.message,'PREVENTIVE_POINTER_CHANGED');
   const replay=await gen(db,s);assert.equal(replay.workOrderId,r.winner.workOrderId);assert.equal(replay.existing,true);
   assert.equal((await db.query("SELECT count(*)::int n FROM work_order_events WHERE source_record_id=$1 AND event_type='created_from_schedule'",[s])).rows[0].n,1);
  });
  await t.test('hour cycle closure first changes pointer; generation observes drift and never attaches late',async()=>{
   const s=await seed(true),prior=await gen(db,s,true);
   const r=await competing(db,async a=>{
    await a.query("UPDATE maintenance_work_orders SET status='completed' WHERE id=$1",[prior.workOrderId]);
    // Fixture simulates the verified live recurrence trigger's OT→schedule lock/clear effect.
    await a.query("UPDATE preventive_maintenance_schedules SET generated_work_order_id=NULL WHERE id=$1",[s]);
    await a.query("UPDATE preventive_maintenance_hour_status_v1 SET hour_status='pending' WHERE schedule_id=$1",[s]);
   },b=>gen(b,s,true));
   assert.equal(r.error?.message,'PREVENTIVE_POINTER_CHANGED');
   await assert.rejects(()=>gen(db,s,true),/PREVENTIVE_NOT_DUE/);
  });
  await t.test('generator locks active OT before schedule; close observes committed existing order',async()=>{
   const s=await seed(),prior=await gen(db,s);
   const r=await competing(db,a=>gen(a,s),b=>b.query("UPDATE maintenance_work_orders SET status='completed' WHERE id=$1",[prior.workOrderId]));
   assert.ifError(r.error);assert.equal(r.winner.workOrderId,prior.workOrderId);
   await assert.rejects(()=>gen(db,s),/PREVENTIVE_CYCLE_UNCHANGED/);
  });
 }finally{if(db)await db.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});
