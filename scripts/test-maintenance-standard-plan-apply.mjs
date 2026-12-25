import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory()) throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb13_plan_fixture_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const f=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=f(1),actor=f(2),asset=f(3),plan=f(4);
const sql=path=>readFileSync(path,'utf8');
const fixture='scripts/fixtures/maintenance-standard-plan-apply-';
const review='docs/production/sql/';
async function connect(){const c=new pg.Client({...config,database});await c.connect();await c.query("SET statement_timeout='12000ms'");await c.query("SELECT set_config('fixture.actor',$1,false)",[actor]);return c;}
async function compete(inspector,first,second){
 const a=await connect(),b=await connect();
 try{
  const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await a.query('BEGIN');const winner=await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));
  let blocked=false;
  for(let i=0;i<80;i++){
   blocked=(await inspector.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;
   if(blocked)break;await new Promise(r=>setTimeout(r,25));
  }
  await a.query('COMMIT');const result=await pending;assert.equal(blocked,true,'must wait on same parent');
  return {winner,...result};
 }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
const apply=(c,id,p=plan)=>c.query('SELECT public.motil_apply_standard_plan_preview_v1($1,$2,$3,$4) AS v',[org,id,p,actor]).then(r=>r.rows[0].v);
const close=(c,id)=>c.query("UPDATE public.maintenance_work_orders SET status='completed' WHERE id=$1",[id]);
const counts=(c,id)=>c.query('SELECT (SELECT count(*)::int FROM public.maintenance_standard_job_plan_applications WHERE work_order_id=$1) AS apps,(SELECT count(*)::int FROM public.work_order_material_requirements WHERE work_order_id=$1) AS reqs',[id]).then(r=>r.rows[0]);
test('MB13 standard plan application in disposable local database',async t=>{
 const admin=new pg.Client(config);await admin.connect();let db,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;db=await connect();
  const raw=sql(fixture+'schema.sql'),idx=raw.indexOf('CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1');
  assert.ok(idx>0);await db.query(raw.slice(0,idx));
  const rt=sql(review+'maintenance-plan-runtime-writers-v2.review.sql'),start=rt.indexOf('CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1'),end=rt.indexOf('CREATE OR REPLACE FUNCTION public.motil_complete_standard_plan_step_preview_v2',start);
  assert.ok(start>=0&&end>start);
  const ws=sql(review+'maintenance-workshop-scope-v2.review.sql'),s=ws.indexOf('CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1'),e=ws.indexOf('REVOKE ALL ON FUNCTION public.motil_assert_workshop_scope_preview_v1',s);
  assert.ok(s>=0&&e>s);await db.query(rt.slice(start,end)+ws.slice(s,e));
  await db.query(sql(review+'maintenance-standard-plan-apply-v1.review.sql'));
  await t.test('16 PostgreSQL assertion scenarios',async()=>{
   const notices=[];const noticeHandler=n=>{if(n.message.startsWith('PASS:'))notices.push(n.message);};
   db.on('notice',noticeHandler);
   try{await db.query(sql(fixture+'cases.sql'));}finally{db.off('notice',noticeHandler);}
   assert.equal(notices.length,16);assert.equal(new Set(notices).size,16);
  });
  async function seed(n){const id=f(n);await db.query("INSERT INTO public.maintenance_work_orders(id,organization_id,canonical_asset_id,status,created_by) VALUES($1,$2,$3,'open',$4)",[id,org,asset,actor]);return id;}
  await t.test('close wins parent; new plan cannot be applied',async()=>{
   const id=await seed(40);const r=await compete(db,a=>close(a,id),b=>apply(b,id));
   assert.equal(r.error?.message,'CLOSE_ORDER_NOT_IN_PROGRESS');assert.deepEqual(await counts(db,id),{apps:0,reqs:0});
  });
  await t.test('apply wins; closing observer sees entire plan, never partial',async()=>{
   const id=await seed(41);const r=await compete(db,a=>apply(a,id),async b=>{await close(b,id);return counts(b,id);});
   assert.equal(r.winner.createdRequirements,2);assert.deepEqual(r.value,{apps:1,reqs:2});
  });
  await t.test('same plan concurrent replay adds no duplicate material',async()=>{
   const id=await seed(42);const r=await compete(db,a=>apply(a,id),b=>apply(b,id));assert.equal(r.winner.createdRequirements,2);assert.equal(r.value?.createdRequirements,0);assert.deepEqual(await counts(db,id),{apps:1,reqs:2});
  });
 }finally{if(db)await db.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});

