import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb14_author_fixture_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const f=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),org=f(1),actor=f(2),asset=f(3);
const sql=path=>readFileSync(path,'utf8'),fixture='scripts/fixtures/maintenance-standard-plan-',review='docs/production/sql/';
async function connect(){const c=new pg.Client({...config,database});await c.connect();await c.query("SET statement_timeout='12000ms'");await c.query("SELECT set_config('fixture.actor',$1,false)",[actor]);return c;}
async function compete(inspector,first,second){
 const a=await connect(),b=await connect();
 try{
  const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');const winner=await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));
  let blocked=false;
  for(let i=0;i<80;i++){blocked=(await inspector.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await new Promise(r=>setTimeout(r,25));}
  await a.query('COMMIT');const result=await pending;assert.equal(blocked,true,'must wait on same plan or parent');
  return {winner,...result};
 }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
const step=(c,id)=>c.query('SELECT public.motil_add_standard_plan_step_preview_v1($1,$2,$3,$4,NULL,NULL,NULL,NULL) AS v',[org,actor,id,'Concurrent step']).then(r=>r.rows[0].v);
const material=(c,id)=>c.query('SELECT public.motil_add_standard_plan_material_preview_v1($1,$2,$3,$4,1,NULL,NULL) AS v',[org,actor,id,'P2']).then(r=>r.rows[0].v);
const status=(c,id,s)=>c.query("SELECT public.motil_change_standard_plan_status_preview_v1($1,$2,$3,$4,'mant_operaciones') AS v",[org,actor,id,s]).then(r=>r.rows[0].v);
const apply=(c,ot,plan)=>c.query('SELECT public.motil_apply_standard_plan_preview_v1($1,$2,$3,$4) AS v',[org,ot,plan,actor]).then(r=>r.rows[0].v);
test('MB14 standard plan authoring lifecycle in disposable database',async t=>{
 const admin=new pg.Client(config);await admin.connect();let db,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;db=await connect();
  await db.query(sql(fixture+'authoring-schema.sql'));await db.query(sql(review+'maintenance-standard-plan-authoring-v1.review.sql'));
  const notices=[];const noticeHandler=n=>{if(n.message.startsWith('PASS:'))notices.push(n.message);};db.on('notice',noticeHandler);
  try{await db.query(sql(fixture+'authoring-cases.sql'));await db.query(sql(fixture+'legacy-rpc-preimage.sql'));await db.query(sql(review+'maintenance-standard-plan-legacy-rpc-fence-v1.review.sql'));await db.query(sql(fixture+'legacy-rpc-cases.sql'));}finally{db.off('notice',noticeHandler);}
  assert.equal(notices.length,21);assert.equal(new Set(notices).size,21);
  // Real candidate dependencies for the cross-writer races; no stub lock functions.
  const rt=sql(review+'maintenance-plan-runtime-writers-v2.review.sql'),a=rt.indexOf('CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1'),b=rt.indexOf('CREATE OR REPLACE FUNCTION public.motil_complete_standard_plan_step_preview_v2',a);
  const ws=sql(review+'maintenance-workshop-scope-v2.review.sql'),s=ws.indexOf('CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1'),e=ws.indexOf('REVOKE ALL ON FUNCTION public.motil_assert_workshop_scope_preview_v1',s);
  assert.ok(a>=0&&b>a&&s>=0&&e>s);await db.query(rt.slice(a,b)+ws.slice(s,e));
  await db.query(sql(review+'maintenance-standard-plan-apply-v1.review.sql'));
  // Isolated fixture only; exact MB13 review defaults false for API.
  await db.query("CREATE OR REPLACE FUNCTION public.motil_standard_plan_apply_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$ SELECT true $$");
  async function seed(n,withStep=true,approved=false){
   const id=f(n);await db.query("INSERT INTO public.maintenance_standard_job_plans(id,organization_id,plan_code,canonical_asset_id,status,name,work_type,reason) VALUES($1,$2,$3,$4,'proposed','Race fixture','preventive','fixture')",[id,org,'RACE-'+n,asset]);
   if(withStep)await step(db,id);if(approved)await status(db,id,'approved');return id;
  }
  async function seedOT(n){const id=f(n);await db.query("INSERT INTO public.maintenance_work_orders(id,organization_id,canonical_asset_id,status,created_by) VALUES($1,$2,$3,'open',$4)",[id,org,asset,actor]);return id;}
  const readStatus=(c,id)=>c.query('SELECT status FROM public.maintenance_standard_job_plans WHERE id=$1',[id]).then(r=>r.rows[0].status);
  await t.test('step wins plan lock; approval observes nonempty authored draft',async()=>{
   const id=await seed(51,false);const r=await compete(db,a=>step(a,id),b=>status(b,id,'approved'));assert.equal(r.value,id);assert.equal(await readStatus(db,id),'approved');
  });
  await t.test('approval wins plan lock; later material write rejected',async()=>{
   const id=await seed(52);const r=await compete(db,a=>status(a,id,'approved'),b=>material(b,id));assert.equal(r.error?.message,'STANDARD_PLAN_NOT_DRAFT');assert.equal((await db.query('SELECT count(*)::int n FROM public.maintenance_standard_job_plan_materials WHERE plan_id=$1',[id])).rows[0].n,0);
  });
  await t.test('retirement wins plan lock; later OT application revalidates approved state',async()=>{
   const id=await seed(53,true,true),ot=await seedOT(63);const r=await compete(db,a=>status(a,id,'inactive'),b=>apply(b,ot,id));assert.equal(r.error?.message,'STANDARD_PLAN_NOT_APPROVED');assert.equal((await db.query('SELECT count(*)::int n FROM public.maintenance_standard_job_plan_applications WHERE plan_id=$1',[id])).rows[0].n,0);
  });
  await t.test('OT apply wins plan lock; retirement detects unseen binding and cannot invalidate',async()=>{
   const id=await seed(54,true,true),ot=await seedOT(64);const r=await compete(db,a=>apply(a,ot,id),b=>status(b,id,'inactive'));assert.equal(r.error?.message,'STANDARD_PLAN_BINDING_CHANGED');assert.equal(await readStatus(db,id),'approved');
   assert.equal((await db.query('SELECT count(*)::int n FROM public.maintenance_standard_job_plan_applications WHERE plan_id=$1 AND status=\'active\'',[id])).rows[0].n,1);
  });
  await t.test('approval waits on preventive parent; rechecks canonical asset',async()=>{
   const id=await seed(55);const schedule=f(23);await db.query("INSERT INTO public.maintenance_standard_job_plan_applications(organization_id,plan_id,preventive_schedule_id,status) VALUES($1,$2,$3,'inactive')",[org,id,schedule]);
   const r=await compete(db,a=>a.query('UPDATE public.preventive_maintenance_schedules SET canonical_asset_id=$1 WHERE id=$2',[f(4),schedule]),b=>status(b,id,'approved'));
   assert.equal(r.error?.message,'STANDARD_PLAN_BINDING_CHANGED');assert.equal(await readStatus(db,id),'proposed');
  });
 }finally{if(db)await db.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});

