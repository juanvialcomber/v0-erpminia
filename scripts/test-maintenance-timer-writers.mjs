import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';

// Disposable CI PostgreSQL only. Never load production credentials.
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'|| !/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||
  process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||
  process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())
  throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb11_timer_fixture';
const sql=p=>readFileSync(p,'utf8');
const id=()=>crypto.randomUUID();
const org=id(),actor=id(),person=id(),otherActor=id(),otherPerson=id(),foreignOrg=id(),foreignActor=id();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const setActor=(c,a=actor)=>c.query("SELECT set_config('mb09.actor',$1,false)",[a]);
const state=async(c,o)=>(await c.query('SELECT status,timer_status,total_timer_seconds,actual_duration_hours,timer_start_time FROM maintenance_work_orders WHERE id=$1',[o])).rows[0];
const events=async(c,o)=>(await c.query('SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1',[o])).rows[0].n;
const timer=async(c,o,action,who=actor)=>(await c.query('SELECT public.update_work_order_timer($1,$2,$3,$4,NULL,$5) AS data',[org,o,action,who,'Pausa de prueba aislada'])).rows[0].data;
const change=async(c,a,b,who=actor)=>(await c.query('SELECT public.switch_work_order_timer($1,$2,$3,$4,NULL,$5) AS data',[org,a,b,who,'Cambio de prueba aislada'])).rows[0].data;
const recover=async(c,o,start,stop,who=actor)=>(await c.query('SELECT public.reconcile_stale_work_order_timer($1,$2,$3,$4,$5,NULL,$6) AS data',[org,o,start,stop,who,'Pausa real de prueba aislada'])).rows[0].data;
async function seed(c,{status='in_progress',createdBy=actor,assigned=person,site=null,timerState='idle',hoursAgo=null,seconds=120,workType='general',schedule='2026-12-25'}={}){
  const order=id();
  const start=hoursAgo===null?null:new Date(Date.now()-hoursAgo*3600000).toISOString();
  await c.query('INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,work_type,status,timer_status,timer_start_time,total_timer_seconds,total_timer_minutes,actual_duration_hours,scheduled_date,workshop_site) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [order,org,createdBy,assigned,workType,status,timerState,start,seconds,Math.floor(seconds/60),seconds/3600,schedule,site]);
  return {order,start};
}
async function seedClose(c,opts={}){
 const {order,start}=await seed(c,opts),asset=id(),eid=id();
 await c.query('UPDATE maintenance_work_orders SET canonical_asset_id=$1 WHERE id=$2',[asset,order]);
 await c.query("INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES($1,$2,'none',1)",[org,order]);
 await c.query("SELECT public.motil_commit_work_order_photo_v2($1,$2,$3,$4,'fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct')",[org,order,eid,org+'/'+order+'/'+eid+'.jpg']);
 await c.query("SELECT public.motil_declare_fluid_closure_v2($1,$2,false,'not_applicable',NULL,false)",[org,order]);
 return {order,start};
}
const close=(c,o,req=id())=>c.query('SELECT public.motil_close_work_order_preview_v1($1,$2,$3,0) AS data',[org,o,req]);
async function denyWithoutMutating(c,order,call,re){
 const before=await state(c,order),count=await events(c,order);
 await assert.rejects(call,re);
 assert.deepEqual(await state(c,order),before);
 assert.equal(await events(c,order),count);
}
async function block(c,holder,waiting,afterLock){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});
 await a.connect();await b.connect();
 try{
  for(const x of [a,b])await setActor(x);
  const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');await holder(a);
  const pending=waiting(b).then(value=>({value}),error=>({error}));
  let blocked=false;
  for(let i=0;i<80;i++){blocked=(await c.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await wait(25);}
  assert.equal(blocked,true,'writer did not wait on parent lock');
  if(afterLock)await afterLock(a);
  await a.query('COMMIT');return await pending;
 }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}

test('MB-11 timer/switch/recovery SQL on disposable actual PostgreSQL only',async t=>{
 const admin=new pg.Client(config);await admin.connect();let c,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() db,current_setting('data_directory') dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;c=new pg.Client({...config,database});await c.connect();
  for(const path of ['scripts/fixtures/maintenance-close-real-schema.sql','docs/production/sql/maintenance-close-atomic-v2.review.sql','scripts/fixtures/maintenance-close-preview-schema.sql','docs/production/sql/maintenance-fluid-writers-v2.review.sql','docs/production/sql/maintenance-photo-writer-v2.review.sql','docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql','docs/production/sql/maintenance-close-preview-v1.review.sql','scripts/fixtures/maintenance-close-preview-timer-schema.sql','docs/production/sql/maintenance-workshop-scope-v2.review.sql','docs/production/sql/maintenance-timer-writers-v2.review.sql','scripts/fixtures/maintenance-technical-close-schema.sql','supabase/migrations/20261228150954_assigned_timer_execution.sql'])await c.query(sql(path));
  for(const [a,o,p] of [[actor,org,person],[otherActor,org,otherPerson],[foreignActor,foreignOrg,id()]]){
   await c.query("INSERT INTO profiles(id,organization_id,role,status) VALUES($1,$2,'tecnico','active')",[a,o]);
   await c.query("INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES($1,$2,$3,'active')",[p,o,a]);
  }
  await setActor(c);
  await t.test('assigned mechanic resumes and pauses without a reason; unrelated actor is denied',async()=>{
   const {order}=await seed(c,{timerState:'paused',seconds:55022});
   const action=(type,who=actor)=>c.query('SELECT public.motil_assigned_timer_action_v1($1,$2,$3,$4,NULL,NULL) AS data',[org,order,type,who]);
   const resumed=await action('resume');assert.equal(resumed.rows[0].data.timer_status,'running');assert.equal(resumed.rows[0].data.total_seconds,55022);
   const paused=await action('pause');assert.equal(paused.rows[0].data.timer_status,'paused');
   await assert.rejects(action('resume',otherActor),/TIMER_ACTOR_DENIED/);
   assert.equal(await events(c,order),2);
   const stale=await seed(c,{timerState:'running',hoursAgo:13,seconds:120});
   const stopped=await actionFor(stale.order,'pause');assert.equal(stopped.rows[0].data.time_review_required,true);assert.equal(stopped.rows[0].data.total_seconds,120);
   async function actionFor(ot,type){return c.query('SELECT public.motil_assigned_timer_action_v1($1,$2,$3,$4,NULL,NULL) AS data',[org,ot,type,actor]);}
  });
  await t.test('linked application identity can operate its uniquely assigned timer',async()=>{
   const alias=id(),auth=id(),{order}=await seed(c,{timerState:'paused'});
   await c.query("INSERT INTO profiles(id,organization_id,role,status) VALUES($1,$2,'tecnico','active')",[alias,org]);
   await c.query('INSERT INTO auth_profile_identity_links(auth_user_id,profile_id) VALUES($1,$2),($1,$3)',[auth,actor,alias]);
   await c.query('UPDATE people SET profile_id=$1 WHERE id=$2',[alias,person]);
   try {
    const resumed=await c.query('SELECT public.motil_assigned_timer_action_v1($1,$2,$3,$4,NULL,NULL) AS data',[org,order,'resume',actor]);
    assert.equal(resumed.rows[0].data.timer_status,'running');
    await c.query('SELECT public.motil_assigned_timer_action_v1($1,$2,$3,$4,NULL,NULL)',[org,order,'pause',actor]);
   } finally {
    await c.query('UPDATE people SET profile_id=$1 WHERE id=$2',[actor,person]);
    await c.query('DELETE FROM auth_profile_identity_links WHERE auth_user_id=$1',[auth]);
    await c.query('DELETE FROM profiles WHERE id=$1',[alias]);
   }
  });
  await t.test('assigned close is retryable and keeps old cycle cost out of current cost',async()=>{
   await c.query('CREATE TRIGGER fixture_preventive BEFORE UPDATE OF status ON public.maintenance_work_orders FOR EACH ROW EXECUTE FUNCTION public.advance_hour_schedule_on_work_order_close_v1()');
   const {order}=await seed(c,{timerState:'paused',workType:'corrective'}),request=id(),schedule=id();
   await c.query("INSERT INTO work_order_closure_cost_snapshots(organization_id,work_order_id,closure_sequence,total_cost,closed_at) VALUES($1,$2,1,900,now()-interval '1 day')",[org,order]);
   await c.query('INSERT INTO preventive_maintenance_schedules(id,generated_work_order_id,enabled,frequency_hours,next_due_meter) VALUES($1,$2,true,100,500)',[schedule,order]);
   const close=()=>c.query('SELECT public.motil_assigned_technical_close_v1($1,$2,$3,$4) AS data',[org,order,actor,request]);
   assert.equal((await close()).rows[0].data.idempotent,false);
   assert.equal((await close()).rows[0].data.idempotent,true);
   assert.equal((await c.query('SELECT count(*)::int n FROM maintenance_cost_intelligence_base_v1 WHERE work_order_id=$1',[order])).rows[0].n,0);
   for(const view of ['maintenance_reliability_base_v1','maintenance_corrective_runtime_events_v1']) assert.equal((await c.query('SELECT count(*)::int n FROM '+view+' WHERE work_order_id=$1',[order])).rows[0].n,0);
   const pending=(await c.query('SELECT generated_work_order_id,next_due_meter FROM preventive_maintenance_schedules WHERE id=$1',[schedule])).rows[0];
   assert.equal(pending.generated_work_order_id,order);assert.equal(Number(pending.next_due_meter),500);
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='preventive_meter_review_required'",[order])).rows[0].n,1);
   await c.query('INSERT INTO work_order_closure_cost_snapshots(organization_id,work_order_id,closure_sequence,total_cost,closed_at) VALUES($1,$2,2,1000,now())',[org,order]);
   assert.equal(Number((await c.query('SELECT total_cost FROM maintenance_cost_intelligence_base_v1 WHERE work_order_id=$1',[order])).rows[0].total_cost),1000);
   for(const view of ['maintenance_reliability_base_v1','maintenance_corrective_runtime_events_v1']) assert.equal(Number((await c.query('SELECT total_cost FROM '+view+' WHERE work_order_id=$1',[order])).rows[0].total_cost),1000);
   await c.query('DROP TRIGGER fixture_preventive ON public.maintenance_work_orders');
  });
  await t.test('service-only readiness and direct actor validation',async()=>{
   const ready=(await c.query("SELECT public.motil_timer_writer_preview_ready_v1() AS ready,has_function_privilege('authenticated','public.motil_timer_writer_preview_ready_v1()','EXECUTE') AS auth")).rows[0];
   assert.equal(ready.ready,true);assert.equal(ready.auth,false);
   const {order}=await seed(c);
   await denyWithoutMutating(c,order,()=>timer(c,order,'play',otherActor),/TIMER_ACTOR_DENIED/);
   await setActor(c,otherActor);await denyWithoutMutating(c,order,()=>timer(c,order,'play',otherActor),/TIMER_ACTOR_DENIED/);
   await setActor(c,foreignActor);await denyWithoutMutating(c,order,()=>timer(c,order,'play',foreignActor),/TIMER_ACTOR_DENIED/);
   await setActor(c);
   await c.query("INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES($1,$2,$3,'active')",[id(),org,actor]);
   await denyWithoutMutating(c,order,()=>timer(c,order,'play'),/TIMER_ACTOR_DENIED/);
   await c.query("DELETE FROM people WHERE organization_id=$1 AND profile_id=$2 AND id<>$3",[org,actor,person]);
  });
  await t.test('historical and terminal orders reject all timer operations',async()=>{
   for(const status of ['completed','closed','cancelled','canceled','unknown',null]){
    const {order}=await seed(c,{status,timerState:'paused'});
    for(const action of ['play','pause','resume','terminate'])await denyWithoutMutating(c,order,()=>timer(c,order,action),/TIMER_ORDER_NOT_ACTIVE/);
   }
   const {order}=await seed(c,{createdBy:null});
   await denyWithoutMutating(c,order,()=>timer(c,order,'play'),/TIMER_ORDER_NOT_ACTIVE/);
  });
  await t.test('normal play pause resume terminate with seconds and event attribution',async()=>{
   const {order}=await seed(c);
   let r=await timer(c,order,'play');assert.equal(r.timer_status,'running');assert.equal(r.total_seconds,120);
   r=await timer(c,order,'pause');assert.equal(r.timer_status,'paused');assert.ok(r.total_seconds>=120);
   const paused=r.total_seconds;
   r=await timer(c,order,'resume');assert.equal(r.total_seconds,paused);
   r=await timer(c,order,'terminate');assert.equal(r.timer_status,'idle');assert.ok(r.total_seconds>=paused);
   assert.equal(await events(c,order),4);
   assert.equal((await c.query('SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND actor_id=$2',[order,actor])).rows[0].n,4);
  });
  await t.test('source→target switch preserves totals, source/target guards and uniqueness',async()=>{
   const {order:a}=await seed(c),{order:b}=await seed(c,{status:'planned',seconds:61});
   await timer(c,a,'play');const r=await change(c,a,b);assert.equal(r.from_timer_status,'paused');assert.equal(r.to_timer_status,'running');
   assert.equal((await state(c,b)).status,'in_progress');assert.equal((await state(c,b)).total_timer_seconds,61);
   const {order:x}=await seed(c,{createdBy:null});
   await denyWithoutMutating(c,b,()=>change(c,b,x),/TIMER_ORDER_NOT_ACTIVE/);
   const {order:y}=await seed(c,{status:'completed'});
   await denyWithoutMutating(c,b,()=>change(c,b,y),/TIMER_ORDER_NOT_ACTIVE/);
   const {order:z}=await seed(c,{status:'planned',schedule:null});
   await denyWithoutMutating(c,b,()=>change(c,b,z),/falta fecha programada/);
   const {order:asset}=await seed(c,{workType:'corrective'});
   await denyWithoutMutating(c,b,()=>change(c,b,asset),/falta activo/);
   const {order:second}=await seed(c);await denyWithoutMutating(c,second,()=>timer(c,second,'play'),/duplicate key/);
   await timer(c,b,'terminate');await timer(c,a,'terminate');
  });
  await t.test('stale timer and explicit recovery excludes unworked hours',async()=>{
   const {order,start}=await seed(c,{timerState:'running',hoursAgo:13,seconds:61});
   const {order:to}=await seed(c);
   await denyWithoutMutating(c,order,()=>timer(c,order,'pause'),/TIMER_RECOVERY_REQUIRED/);
   await denyWithoutMutating(c,order,()=>timer(c,order,'terminate'),/TIMER_RECOVERY_REQUIRED/);
   await denyWithoutMutating(c,order,()=>change(c,order,to),/TIMER_RECOVERY_REQUIRED/);
   await denyWithoutMutating(c,order,()=>recover(c,order,new Date(Date.parse(start)+1000).toISOString(),start),/cambió/);
   await denyWithoutMutating(c,order,()=>recover(c,order,start,new Date(Date.now()+60000).toISOString()),/pausa real/);
   await denyWithoutMutating(c,order,()=>recover(c,order,start,new Date(Date.parse(start)-60000).toISOString()),/pausa real/);
   const r=await recover(c,order,start,new Date(Date.parse(start)+7200000).toISOString());
   assert.equal(r.total_seconds,7261);assert.equal(r.timer_status,'paused');assert.equal((await state(c,order)).status,'in_progress');assert.equal(await events(c,order),1);
  });
  await t.test('real atomic closure rejects stale timer and wins parent lock against timer play',async()=>{
   // Only this disposable fixture may enable the otherwise false preview marker.
   await c.query("CREATE OR REPLACE FUNCTION public.motil_atomic_close_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS 'SELECT true'");
   const {order:stale,start}=await seedClose(c,{timerState:'running',hoursAgo:13,seconds:61});
   await denyWithoutMutating(c,stale,()=>close(c,stale),/TIMER_RECOVERY_REQUIRED/);
   assert.equal((await c.query('SELECT count(*)::int n FROM work_order_closure_cost_snapshots WHERE work_order_id=$1',[stale])).rows[0].n,0);
   await recover(c,stale,start,new Date(Date.parse(start)+7200000).toISOString());
   const {order}=await seedClose(c);
   const result=await block(c,a=>close(a,order),b=>timer(b,order,'play'));
   assert.match(result.error?.message??'',/TIMER_ORDER_NOT_ACTIVE/);
   assert.equal((await state(c,order)).status,'completed');
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='work_order_closed'",[order])).rows[0].n,1);
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='timer_play'",[order])).rows[0].n,0);
  });
  await t.test('workshop ED denied outside site even with matching role matrix',async()=>{
   const cargo=id(),head=id(),headPerson=id();
   await c.query("INSERT INTO cargos(id,name) VALUES($1,'jefe de taller mina don jaime')",[cargo]);
   await c.query("INSERT INTO profiles(id,organization_id,role,status,cargo_id) VALUES($1,$2,'jefe_mantencion','active',$3)",[head,org,cargo]);
   await c.query("INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES($1,$2,$3,'active')",[headPerson,org,head]);
   await c.query("INSERT INTO role_matrix(cargo_id,module_key,access_level) VALUES($1,'mant_operaciones','ED')",[cargo]);
   await setActor(c,head);
   const {order:outside}=await seed(c,{site:'Peumo',assigned:otherPerson});
   await denyWithoutMutating(c,outside,()=>timer(c,outside,'play',head),/TIMER_WORKSHOP_DENIED/);
   const {order:unclassified}=await seed(c,{assigned:otherPerson});
   await denyWithoutMutating(c,unclassified,()=>timer(c,unclassified,'play',head),/TIMER_WORKSHOP_DENIED/);
   const {order:inside}=await seed(c,{site:'Don Jaime',assigned:otherPerson});
   assert.equal((await timer(c,inside,'play',head)).timer_status,'running');
   await timer(c,inside,'terminate',head);
   await setActor(c);
  });
  await t.test('post-lock elapsed clock and terminal/assignment race',async()=>{
   const {order}=await seed(c,{timerState:'running',hoursAgo:0,seconds:0});
   const pause=await block(c,a=>a.query('SELECT 1 FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[order]),b=>timer(b,order,'pause'),()=>wait(1250));
   assert.equal(pause.error,undefined);assert.ok(pause.value.total_seconds>=1);
   const another=await seed(c,{timerState:'running',hoursAgo:0,seconds:0});
   const failed=await block(c,a=>a.query('SELECT 1 FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[another.order]),b=>timer(b,another.order,'terminate'),a=>a.query("UPDATE maintenance_work_orders SET status='completed' WHERE id=$1",[another.order]));
   assert.match(failed.error?.message??'',/TIMER_ORDER_NOT_ACTIVE/);assert.equal(await events(c,another.order),0);
   // Clear synthetic corrupt running pointer only inside the disposable fixture.
   await c.query("UPDATE maintenance_work_orders SET timer_status='idle' WHERE id=$1",[another.order]);
   const {order:reassigned}=await seed(c);
   const denied=await block(c,a=>a.query('SELECT 1 FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[reassigned]),b=>timer(b,reassigned,'play'),a=>a.query('UPDATE maintenance_work_orders SET assigned_person_id=$1 WHERE id=$2',[otherPerson,reassigned]));
   assert.match(denied.error?.message??'',/TIMER_ACTOR_DENIED/);assert.equal(await events(c,reassigned),0);
  });
 }finally{
  if(c)await c.end();
  if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');
  await admin.end();
 }
});
