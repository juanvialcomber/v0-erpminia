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
import {parseAtomicCloseRequest,executeAtomicClose,ATOMIC_CLOSE_RPC,ATOMIC_CLOSE_PREVIEW_READY_RPC} from '../lib/maintenance/atomic-close-api.mjs';
const database='motil_mb10_preview_fixture';
const sql=path=>readFileSync(path,'utf8');
const org='00000000-0000-0000-0000-000000001101',actor='00000000-0000-0000-0000-000000001102',person='00000000-0000-0000-0000-000000001103';
const requestId='00000000-0000-0000-0000-000000001104';
const newId=()=>crypto.randomUUID();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const close=(c,order,req=requestId)=>c.query('SELECT public.motil_close_work_order_preview_v1($1,$2,$3,0) AS data',[org,order,req]);
const fluid=(c,order)=>c.query("SELECT public.motil_record_fluid_usage_v2($1,$2,'{\"fluid_name\":\"fixture\",\"quantity_liters\":1}'::jsonb)",[org,order]);
async function seed(db,order){
  const asset=newId(),eid=newId();
  await db.query("INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours) VALUES($1,$2,$3,$4,$5,'general','in_progress','idle',1)",[order,org,actor,person,asset]);
  await db.query("INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES($1,$2,'none',1)",[org,order]);
  await db.query("SELECT set_config('mb09.actor',$1,false)",[actor]);
  await db.query("SELECT public.motil_commit_work_order_photo_v2($1,$2,$3,$4,'fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct')",[org,order,eid,org+'/'+order+'/'+eid+'.jpg']);
  await db.query("SELECT public.motil_declare_fluid_closure_v2($1,$2,false,'not_applicable',NULL,false)",[org,order]);
}
async function competing(db,first,second,expectedError){
  const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});await a.connect();await b.connect();
  try{
    for(const c of [a,b])await c.query("SELECT set_config('mb09.actor',$1,false)",[actor]);
    const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await a.query('BEGIN');await first(a);
    const pending=second(b).then(value=>({value}),error=>({error}));
    let blocked=false;
    for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await wait(25);}
    await a.query('COMMIT');
    const result=await pending;assert.equal(blocked,true);assert.match(result.error?.message??'',expectedError);
  }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
test('MB-10 candidate preview runtime: real PostgreSQL test fixture only',async t=>{
  const admin=new pg.Client(config);await admin.connect();let db;
  try{
    const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
    assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
    await admin.query('CREATE DATABASE '+database);db=new pg.Client({...config,database});await db.connect();
    for(const path of ['scripts/fixtures/maintenance-close-real-schema.sql','docs/production/sql/maintenance-close-atomic-v2.review.sql','scripts/fixtures/maintenance-close-preview-schema.sql','docs/production/sql/maintenance-fluid-writers-v2.review.sql','docs/production/sql/maintenance-photo-writer-v2.review.sql','docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql','docs/production/sql/maintenance-close-preview-v1.review.sql'])await db.query(sql(path));
    await t.test('eight actual SQL fixture scenarios: guard, atomic rollback, evidence, retry, cycle and post-close corrections',async()=>{
      await db.query(sql('scripts/fixtures/maintenance-close-preview-cases.sql'));
      assert.equal((await db.query('SELECT count(*)::int AS n FROM maintenance_work_orders')).rows[0].n,8);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM work_order_closure_cost_snapshots')).rows[0].n,4);
    });
    await t.test('plan and runtime writers preserve canonical authorization and rollback event failures; reject terminal orders',async()=>{
      await db.query(sql('scripts/fixtures/maintenance-close-preview-plan-runtime.sql'));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_events WHERE organization_id='00000000-0000-0000-0000-000000001201' AND event_type IN ('standard_plan_step_completed','runtime_evidence_recorded')")).rows[0].n,2);
    });
    await t.test('service role with read-only delegation tables can attest and close as exact supervisor',async()=>{
      await db.query(sql('scripts/fixtures/maintenance-close-preview-service-role.sql'));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_closure_cost_snapshots WHERE organization_id='00000000-0000-0000-0000-000000001301'")).rows[0].n,1);
    });
    await db.query('INSERT INTO profiles(id,organization_id,role,status) VALUES($1,$2,\'tecnico\',\'active\')',[actor,org]);
    await db.query('INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES($1,$2,$3,\'active\')',[person,org,actor]);
    await t.test('real writer wins lock: closure waits and rejects stale signature',async()=>{
      const order=newId();await seed(db,order);
      await competing(db,c=>fluid(c,order),c=>close(c,order),/CLOSE_FLUID_DECLARATION_STALE/);
      assert.equal((await db.query('SELECT status FROM maintenance_work_orders WHERE id=$1',[order])).rows[0].status,'in_progress');
    });
    await t.test('real closure wins lock: concurrent fluid writer fails, no orphan row',async()=>{
      const order=newId();await seed(db,order);
      await competing(db,c=>close(c,order),c=>fluid(c,order),/CLOSE_ORDER_NOT_IN_PROGRESS/);
      assert.equal((await db.query('SELECT count(*)::int AS n FROM maintenance_fluid_usage_records WHERE work_order_id=$1',[order])).rows[0].n,0);
    });
    await t.test('application transport adapter real database: response lost after commit, retry gives same receipt',async()=>{
      const order=newId();await seed(db,order);
      const parsed=parseAtomicCloseRequest({request_id:requestId,expected_previous_closure_sequence:0},org,order);
      let lose=true;
      const rpc=async(name,args)=>{
        if(name===ATOMIC_CLOSE_PREVIEW_READY_RPC)return {data:(await db.query('SELECT public.motil_atomic_close_preview_ready_v1() AS ready')).rows[0].ready};
        assert.equal(name,ATOMIC_CLOSE_RPC);
        try{
          const result=(await db.query('SELECT public.motil_close_work_order_preview_v1($1,$2,$3,$4) AS data',[args.p_organization_id,args.p_work_order_id,args.p_request_id,args.p_expected_previous_closure_sequence])).rows[0].data;
          if(lose){lose=false;return Promise.reject(Error('fixture: response lost after commit'));}
          return {data:result};
        }catch(error){return {error:{message:error.message,code:error.code}};}
      };
      const first=await executeAtomicClose(rpc,parsed);assert.equal(first.status,503);assert.equal(first.body.retryable,true);
      assert.equal((await db.query('SELECT status FROM maintenance_work_orders WHERE id=$1',[order])).rows[0].status,'completed');
      const replay=await executeAtomicClose(rpc,parsed);assert.equal(replay.status,200);assert.equal(replay.body.receipt.idempotent,true);
      assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_events WHERE work_order_id=$1 AND event_type='work_order_closed'",[order])).rows[0].n,1);
    });
  }finally{if(db)await db.end();await admin.query('DROP DATABASE IF EXISTS '+database+' WITH (FORCE)');await admin.end();}
});
