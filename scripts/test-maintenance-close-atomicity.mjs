import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';

// Disposable CI PostgreSQL only. No production URL, credentials or operational data.
// This certifies the proposed shared-lock protocol on a fixture, not the deployed RPC.
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||
  !/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||
  process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||
  !process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())
  throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb08_atomic_fixture';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const assertState=async(db,id,status,hours,receipts)=>{
  const {rows}=await db.query('SELECT status,actual_hours::text AS hours FROM mb08_atomic.orders WHERE id=$1',[id]);
  assert.deepEqual(rows,[{status,hours:String(hours)}]);
  const count=await db.query('SELECT count(*)::int AS n FROM mb08_atomic.receipts WHERE order_id=$1',[id]);
  assert.equal(count.rows[0].n,receipts);
};
async function race(db,first,second,expectedError){
  const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});
  await a.connect();await b.connect();
  try{
    const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await a.query('BEGIN');await b.query('BEGIN');
    await a.query(first.text,first.values);
    const pending=b.query(second.text,second.values).then(value=>({value}),error=>({error}));
    let blocked=false;
    for(let i=0;i<80;i++){
      blocked=(await db.query('SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;
      if(blocked)break;
      await sleep(25);
    }
    if(!blocked){await a.query('ROLLBACK');await pending;assert.fail('Second session never blocked on first session');}
    await a.query('COMMIT');
    const response=await pending;
    assert.match(response.error?.message??'',new RegExp(expectedError));
    await b.query('ROLLBACK');
  }finally{
    await a.query('ROLLBACK').catch(()=>{});
    await b.query('ROLLBACK').catch(()=>{});
    await a.end();await b.end();
  }
}
const close=(id,actor=7,hours=2)=>({text:'SELECT mb08_atomic.close_order($1,1,$2,$3)',values:[id,actor,hours]});
const change=(id,kind)=>({text:'SELECT mb08_atomic.change_evidence($1,1,$2)',values:[id,kind]});
test('MB-08 isolated PostgreSQL: exact scheduled-preventive migration preimage fixture and shared-lock prototype',async t=>{
  const admin=new pg.Client(config);await admin.connect();
  let db;
  try{
    const proof=(await admin.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, inet_server_addr() IS NULL AS local_socket")).rows[0];
    assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);
    assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
    await admin.query('CREATE DATABASE '+database);
    db=new pg.Client({...config,database});await db.connect();
    await t.test('scheduled preventive migration preserves other guards and service-only capability in isolated preimage fixture',async()=>{
      await db.query(readFileSync('scripts/fixtures/maintenance-close-scheduled-preimage.sql','utf8'));
      const before=await db.query("SELECT ready_to_close FROM public.work_order_close_readiness_v2 WHERE id='00000000-0000-4000-8000-000000000001'");
      assert.equal(before.rows[0].ready_to_close,false);
      await db.query(readFileSync('supabase/migrations/20261222144500_motil_scheduled_preventive_close.sql','utf8'));
      const result=await db.query("SELECT public.motil_scheduled_preventive_close_ready_v1() AS capability, public.close_work_order_safely('00000000-0000-4000-8000-000000000001') AS accepted");
      assert.deepEqual(result.rows[0],{capability:true,accepted:true});
      const rows=(await db.query("SELECT id::text,ready_to_close FROM public.work_order_close_readiness_v2 ORDER BY id")).rows;
      assert.deepEqual(rows.map(x=>x.ready_to_close),[true,false,false,false,true]);
      for(const suffix of ['2','3','4']){
        await assert.rejects(db.query("SELECT public.close_work_order_safely($1)",['00000000-0000-4000-8000-00000000000'+suffix]),/root_required/);
      }
      const acl=(await db.query("SELECT has_function_privilege('anon','public.motil_scheduled_preventive_close_ready_v1()','execute') AS anon, has_function_privilege('authenticated','public.motil_scheduled_preventive_close_ready_v1()','execute') AS authenticated,has_function_privilege('service_role','public.motil_scheduled_preventive_close_ready_v1()','execute') AS service")).rows[0];
      assert.deepEqual(acl,{anon:false,authenticated:false,service:true});
    });
    await db.query(readFileSync('scripts/fixtures/maintenance-close-atomic-prototype.sql','utf8'));
    await db.query("INSERT INTO mb08_atomic.orders(id,tenant,assigned_actor,root_cause,preventive_actions,declaration_rev,declared_actor,declared_used,declared_count) SELECT i,1,7,'fixture cause','fixture prevention',1,7,false,0 FROM generate_series(1,12) i");
    await t.test('two closers: only one can complete and one receipt is recorded',async()=>{
      await race(db,close(1),close(1),'ORDER_NOT_IN_PROGRESS');await assertState(db,1,'completed',2,1);
    });
    await t.test('evidence writer wins: changed fluid and waste require a fresh declaration',async()=>{
      await race(db,change(2,'usage'),close(2),'STALE_FLUID_DECLARATION');await assertState(db,2,'in_progress',1,0);
      await race(db,change(3,'waste'),close(3),'STALE_FLUID_DECLARATION');await assertState(db,3,'in_progress',1,0);
    });
    await t.test('closer wins: child writer cannot mutate completed order',async()=>{
      await race(db,close(4),change(4,'usage'),'ORDER_NOT_IN_PROGRESS');await assertState(db,4,'completed',2,1);
      assert.equal((await db.query('SELECT usage_count FROM mb08_atomic.orders WHERE id=4')).rows[0].usage_count,0);
    });
    await t.test('timer, photo and actor changes winning the lock fail closed',async()=>{
      await race(db,change(5,'restart_timer'),close(5),'TIMER_NOT_STOPPED');await assertState(db,5,'in_progress',1,0);
      await race(db,change(6,'remove_photo'),close(6),'PHOTO_REQUIRED');await assertState(db,6,'in_progress',1,0);
      await race(db,change(7,'change_assignee'),close(7),'ACTOR_SCOPE_DENIED');await assertState(db,7,'in_progress',1,0);
    });
    await t.test('delegation revocation before closure is revalidated after lock',async()=>{
      await db.query("UPDATE mb08_atomic.orders SET delegated_actor=8,delegated_until=clock_timestamp()+interval '1 hour',declared_actor=8 WHERE id=8");
      await race(db,change(8,'revoke_delegate'),close(8,8,1),'ACTOR_SCOPE_DENIED');await assertState(db,8,'in_progress',1,0);
    });
    await t.test('rollback and unique-receipt failure do not leave partial status, timer or hours',async()=>{
      await db.query('BEGIN');await db.query(close(9).text,close(9).values);await db.query('ROLLBACK');
      await assertState(db,9,'in_progress',1,0);
      await db.query('INSERT INTO mb08_atomic.receipts VALUES (10,7,1,1)');
      await assert.rejects(db.query(close(10).text,close(10).values),/duplicate key/);
      await assertState(db,10,'in_progress',1,1);
      assert.equal((await db.query('SELECT timer_state FROM mb08_atomic.orders WHERE id=10')).rows[0].timer_state,'stopped');
    });
    await t.test('scope and plan guards cannot be bypassed',async()=>{
      await assert.rejects(db.query('SELECT mb08_atomic.close_order(11,2,7,2)'),/ORDER_SCOPE_DENIED/);
      await assert.rejects(db.query('SELECT mb08_atomic.close_order(11,1,8,2)'),/ACTOR_SCOPE_DENIED/);
      await db.query('UPDATE mb08_atomic.orders SET pending_cost=true WHERE id=11');
      await assert.rejects(db.query(close(11).text,close(11).values),/PLAN_OR_COST_PENDING/);
      await assertState(db,11,'in_progress',1,0);
    });
  }finally{if(db)await db.end();await admin.end();}
});
