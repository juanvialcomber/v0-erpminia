import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';import {dirname} from 'node:path';import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb14_assignment_fixture',id=()=>crypto.randomUUID(),sql=p=>readFileSync(p,'utf8'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const org=id(),actor=id(),actorPerson=id(),p1=id(),p2=id(),profile1=id(),profile2=id(),cargo=id(),asset=id();
const setActor=c=>c.query("SELECT set_config('mb09.actor',$1,false)",[actor]);
const expected=async(c,ot)=>(await c.query("SELECT fixture_assignment_expected($1) AS state",[ot])).rows[0].state;
const assign=(c,ot,p,v)=>c.query('SELECT public.motil_assign_work_order_person_preview_v2($1,$2,$3,$4::jsonb) AS receipt',[org,ot,p,JSON.stringify(v)]);
const review=(c,rv)=>c.query("SELECT public.motil_create_review_work_order_assigned_preview_v2($1,$2,$3,$4,$5,'Fixture review','corrective','critical',current_date,NULL) AS receipt",[org,rv,asset,p1,actor]);
async function seed(c,person=null){
 const ot=id();await c.query("INSERT INTO maintenance_work_orders(id,organization_id,created_by,title,work_order_number,canonical_asset_id,assigned_person_id,assigned_to_name,status,timer_status,work_type,scheduled_date) VALUES($1,$2,$3,'Fixture',$4,$5,$6,$7,'open','idle','general',current_date)",[ot,org,actor,ot,asset,person,person?'Person One':null]);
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
test('MB14 assignment RPC review: actual disposable PostgreSQL only',async t=>{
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
   'scripts/fixtures/maintenance-lifecycle-writers-schema.sql','docs/production/sql/maintenance-lifecycle-writers-v2.review.sql',
   'scripts/fixtures/maintenance-assignment-writers-schema.sql','docs/production/sql/maintenance-planning-writers-v2.review.sql','docs/production/sql/maintenance-assignment-writers-v2.review.sql'
  ])await c.query(sql(file));
  await t.test('sequential assignment/review/legacy/planner direct-SQL guards and rollback',async()=>{await c.query(sql('scripts/fixtures/maintenance-assignment-writers-cases.sql'));});
  await c.query("INSERT INTO cargos VALUES($1,'jefe de planificación')",[cargo]);
  await c.query("INSERT INTO profiles(id,organization_id,role,status,cargo_id,full_name) VALUES($1,$2,'admin','active',$3,'Leader'),($4,$2,'tecnico','active',NULL,'Person One'),($5,$2,'tecnico','active',NULL,'Person Two')",[actor,org,cargo,profile1,profile2]);
  await c.query("INSERT INTO people(id,organization_id,profile_id,employment_status,full_name) VALUES($1,$2,$3,'active','Leader'),($4,$2,$5,'active','Person One'),($6,$2,$7,'active','Person Two')",[actorPerson,org,actor,p1,profile1,p2,profile2]);
  await c.query('INSERT INTO auth.users VALUES($1)',[actor]);await c.query("INSERT INTO canonical_assets_current VALUES($1,$2,'Don Jaime',true)",[asset,org]);
  await setActor(c);
  await t.test('assignment wins, later stale assignment rejects exact parent preimage',async()=>{
   const ot=await seed(c),ver=await expected(c,ot);
   const r=await compete(c,a=>assign(a,ot,p1,ver),b=>assign(b,ot,p2,ver));
   assert.match(r.error?.message??'',/ASSIGNMENT_PREIMAGE_CHANGED/);
   assert.equal((await c.query('SELECT assigned_person_id FROM maintenance_work_orders WHERE id=$1',[ot])).rows[0].assigned_person_id,p1);
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='person_assigned'",[ot])).rows[0].n,1);
  });
  await t.test('start wins, late assignment rejects non-planning parent',async()=>{
   const ot=await seed(c,p1),ver=await expected(c,ot),lifecycle=(await c.query("SELECT fixture_lifecycle_expected($1) AS state",[ot])).rows[0].state;
   const r=await compete(c,a=>a.query("SELECT public.motil_patch_work_order_preview_v2($1,$2,$3::jsonb,'{\"status\":\"in_progress\"}')",[org,ot,JSON.stringify(lifecycle)]),b=>assign(b,ot,p2,ver));
   assert.match(r.error?.message??'',/ASSIGNMENT_ORDER_FROZEN/);
   assert.equal((await c.query('SELECT assigned_person_id FROM maintenance_work_orders WHERE id=$1',[ot])).rows[0].assigned_person_id,p1);
  });
  await t.test('concurrent review creation commits once; later exact replay returns same OT',async()=>{
   const rv=id();await c.query("INSERT INTO operational_maintenance_reviews(id,organization_id,source_report_id,canonical_asset_id,review_reason,status) VALUES($1,$2,$3,$4,'out_of_service','accepted')",[rv,org,id(),asset]);
   const r=await compete(c,a=>review(a,rv),b=>review(b,rv));
   assert.match(r.error?.message??'',/ASSIGNMENT_REVIEW_CHANGED/);
   const first=r.winner.rows[0].receipt.data.id,retry=(await review(c,rv)).rows[0].receipt;
   assert.equal(retry.data.id,first);assert.equal(retry.idempotentReplay,true);
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE work_order_id=$1 AND event_type='person_assigned'",[first])).rows[0].n,1);
  });
 }finally{if(c)await c.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});
