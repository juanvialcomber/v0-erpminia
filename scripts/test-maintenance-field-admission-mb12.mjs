import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';

// Never use a remote DB or operational data.
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||
 process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||
 process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())
 throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb12_admission_fixture',id=()=>crypto.randomUUID(),sql=p=>readFileSync(p,'utf8');
const org=id(),actor=id(),person=id(),otherOrg=id(),otherActor=id(),otherPerson=id(),asset=id();
const setActor=(c,a=actor)=>c.query("SELECT set_config('mb09.actor',$1,false)",[a]);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function seed(c,{orgId=org,actorId=actor,assigned=person,a=asset,workType='corrective',schedule='2026-12-25',status='open',timer='idle'}={}){
 const order=id();
 await c.query('INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,scheduled_date,status,timer_status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[order,orgId,actorId,assigned,a,workType,schedule,status,timer]);
 return order;
}
const start=(c,o)=>c.query("SELECT public.motil_field_action_preview_v2($1,$2,$3,'start','open') AS result",[org,o,person]);
const ordinary=(c,o)=>c.query("UPDATE maintenance_work_orders SET status='in_progress' WHERE id=$1",[o]);
const running=(c,o)=>c.query("UPDATE maintenance_work_orders SET timer_status='running' WHERE id=$1",[o]);
const state=async(c,o)=>(await c.query('SELECT status,timer_status,start_date FROM maintenance_work_orders WHERE id=$1',[o])).rows[0];
const events=async(c,o)=>(await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='field_started'",[o])).rows[0].n;
async function race(db,first,second){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});await a.connect();await b.connect();
 try{
  await setActor(a);await setActor(b);
  const apid=(await a.query('SELECT pg_backend_pid() pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  await a.query('BEGIN');await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));
  let blocked=false;
  for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await wait(25);}
  await a.query('COMMIT');const r=await pending;assert.equal(blocked,true,'different orders did not share assignee gate');return r;
 }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}

test('MB-12 field/ordinary start and timer admission share transactional guard',async t=>{
 const admin=new pg.Client(config);await admin.connect();let db,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() db,current_setting('data_directory') dir,inet_server_addr() IS NULL local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;db=new pg.Client({...config,database});await db.connect();
  for(const p of ['scripts/fixtures/maintenance-close-real-schema.sql','docs/production/sql/maintenance-close-atomic-v2.review.sql','scripts/fixtures/maintenance-close-preview-schema.sql','docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql','scripts/fixtures/maintenance-field-writers-schema.sql','docs/production/sql/maintenance-field-writers-v2.review.sql'])await db.query(sql(p));
  for(const [o,a,p] of [[org,actor,person],[otherOrg,otherActor,otherPerson]]){
    await db.query("INSERT INTO profiles(id,organization_id,role,status) VALUES($1,$2,'tecnico','active')",[a,o]);
    await db.query("INSERT INTO people(id,organization_id,profile_id,employment_status,full_name) VALUES($1,$2,$3,'active','Fixture person')",[p,o,a]);
  }
  await setActor(db);
  await t.test('same release fields: asset required except general, scheduler required except emergency',async()=>{
   for(const [opts,reason] of [[{a:null},'START_ASSET_REQUIRED'],[{schedule:null},'START_SCHEDULE_REQUIRED'],[{a:null,workType:'emergency',schedule:null},'START_ASSET_REQUIRED']]){
     const order=await seed(db,opts);
     await assert.rejects(()=>start(db,order),new RegExp(reason));
     await assert.rejects(()=>ordinary(db,order),new RegExp(reason));
     assert.equal((await state(db,order)).status,'open');assert.equal(await events(db,order),0);
   }
   const noPerson=await seed(db,{assigned:null});
   await assert.rejects(()=>ordinary(db,noPerson),/START_ASSIGNEE_REQUIRED/);
   for(const opts of [{a:null,workType:'general'},{workType:'emergency',schedule:null}]){
     const order=await seed(db,opts);
     await start(db,order);assert.equal((await state(db,order)).status,'in_progress');assert.equal(await events(db,order),1);
     await db.query("SELECT public.motil_field_action_preview_v2($1,$2,$3,'start','in_progress')",[org,order,person]);assert.equal(await events(db,order),1);
   }
  });
  await t.test('other running timer blocks both starts; foreign org and other assignee do not',async()=>{
   const blocker=await seed(db);await running(db,blocker);
   const target=await seed(db);
   await assert.rejects(()=>start(db,target),/START_OTHER_TIMER_RUNNING/);
   await assert.rejects(()=>ordinary(db,target),/START_OTHER_TIMER_RUNNING/);
   assert.equal((await state(db,target)).status,'open');assert.equal(await events(db,target),0);
   await db.query("UPDATE maintenance_work_orders SET timer_status='idle' WHERE id=$1",[blocker]);
   const foreign=await seed(db,{orgId:otherOrg,actorId:otherActor,assigned:person});await running(db,foreign);
   const different=await seed(db,{assigned:id()});await running(db,different);
   await start(db,target);assert.equal((await state(db,target)).status,'in_progress');
   await db.query("UPDATE maintenance_work_orders SET timer_status='idle' WHERE id IN ($1,$2)",[foreign,different]);
  });
  await t.test('field start can precede timer for another order, but timer first blocks field start after lock wait',async()=>{
   const target=await seed(db),timer=await seed(db);
   const timerFirst=await race(db,c=>running(c,timer),c=>start(c,target));
   assert.match(timerFirst.error?.message??'',/START_OTHER_TIMER_RUNNING/);
   assert.equal((await state(db,target)).status,'open');assert.equal(await events(db,target),0);
   await db.query("UPDATE maintenance_work_orders SET timer_status='idle' WHERE id=$1",[timer]);
   const fieldFirst=await race(db,c=>start(c,target),c=>running(c,timer));
   assert.ifError(fieldFirst.error);assert.equal((await state(db,target)).status,'in_progress');assert.equal(await events(db,target),1);
   assert.equal((await state(db,timer)).timer_status,'running');
   await db.query("UPDATE maintenance_work_orders SET timer_status='idle' WHERE id=$1",[timer]);
  });
  await t.test('same transaction rolls back start event and status on failure',async()=>{
   const order=await seed(db);
   await db.query("SELECT set_config('mb10.event_fault','field_started',false)");
   try{await assert.rejects(()=>start(db,order),/MB10_INJECTED_EVENT_FAILURE/);}finally{await db.query("SELECT set_config('mb10.event_fault','',false)");}
   assert.equal((await state(db,order)).status,'open');assert.equal((await state(db,order)).start_date,null);assert.equal(await events(db,order),0);
  });
 }finally{if(db)await db.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});
