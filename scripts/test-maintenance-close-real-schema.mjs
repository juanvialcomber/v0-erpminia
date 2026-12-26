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
const database='motil_mb09_schema_fixture';
const sql=path=>readFileSync(path,'utf8');
const o='00000000-0000-0000-0000-000000000101',actor='00000000-0000-0000-0000-000000000102',person='00000000-0000-0000-0000-000000000103',order='00000000-0000-0000-0000-000000000104',req='00000000-0000-0000-0000-000000000105';
const close=(client,id=req)=>client.query('SELECT public.close_work_order_safely_v2($1,$2,$3,NULL,NULL,NULL,false,false) AS receipt',[o,order,id]);
test('MB-09 schema-shaped fixture: isolated PostgreSQL, live function bodies and candidate protocol',async t=>{
  const admin=new pg.Client(config);await admin.connect();
  let db;
  try{
    const proof=(await admin.query("SELECT current_database() AS db, current_setting('data_directory') AS dir, inet_server_addr() IS NULL AS local_socket")).rows[0];
    assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);
    assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
    await admin.query('CREATE DATABASE '+database);
    db=new pg.Client({...config,database});await db.connect();
    await db.query(sql('scripts/fixtures/maintenance-close-real-schema.sql'));
    await db.query(sql('docs/production/sql/maintenance-close-atomic-v2.review.sql'));
    await t.test('eight execution, rollback, photo, tenant, stale declaration and consumed request cases',async()=>{
      await db.query(sql('scripts/fixtures/maintenance-close-real-schema-cases.sql'));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM maintenance_work_orders WHERE organization_id='00000000-0000-0000-0000-000000000001'")).rows[0].n,8);
      assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_closure_cost_snapshots WHERE organization_id='00000000-0000-0000-0000-000000000001'")).rows[0].n,3);
    });
    await t.test('eight actor/delegation cases and service-only privilege',async()=>{
      await db.query(sql('scripts/fixtures/maintenance-close-real-schema-delegates.sql'));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM maintenance_work_orders WHERE organization_id='00000000-0000-0000-0000-000000000011'")).rows[0].n,8);
      assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_closure_cost_snapshots WHERE organization_id='00000000-0000-0000-0000-000000000011'")).rows[0].n,2);
    });
    await t.test('actual scheduled-preventive migration on schema-shaped preimage: six physical evidence and lifecycle cases',async()=>{
      await db.query(sql('scripts/fixtures/maintenance-close-real-schema-readiness.sql'));
      await db.query(sql('supabase/migrations/20261222144500_motil_scheduled_preventive_close.sql'));
      await db.query(sql('scripts/fixtures/maintenance-close-real-schema-physical.sql'));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM maintenance_work_orders WHERE organization_id='00000000-0000-0000-0000-000000000201'")).rows[0].n,6);
      assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_closure_cost_snapshots WHERE organization_id='00000000-0000-0000-0000-000000000201'")).rows[0].n,2);
    });
    await t.test('two real sessions: same request waits for row lock and returns same receipt',async()=>{
      await db.query('INSERT INTO profiles(id,organization_id,role,status) VALUES($1,$2,\'tecnico\',\'active\')',[actor,o]);
      await db.query('INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES($1,$2,$3,\'active\')',[person,o,actor]);
      await db.query("INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,work_type,status,timer_status,total_timer_seconds,total_timer_minutes,actual_duration_hours) VALUES($1,$2,$3,$4,'general','in_progress','paused',3600,60,1)",[order,o,actor,person]);
      await db.query("INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES($1,$2,'none',7)",[o,order]);
      await db.query("INSERT INTO work_order_evidence_files(organization_id,work_order_id,evidence_type) VALUES($1,$2,'photo')",[o,order]);
      await db.query("INSERT INTO work_order_events(organization_id,work_order_id,event_type,actor_id,payload,summary) VALUES($1,$2,'fluid_closure_declared',$3,$4,'fixture')",[o,order,actor,{fluids_used:false,fluid_usage_count:0,linked_waste_count:0,waste_status:'not_applicable',declared_by_assigned_executor:true}]);
      const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});await a.connect();await b.connect();
      try {
        for(const c of [a,b])await c.query("SELECT set_config('mb09.actor',$1,false)",[actor]);
        const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
        await a.query('BEGIN');
        const first=(await close(a)).rows[0].receipt;
        const pending=close(b).then(value=>({value}),error=>({error}));
        let blocked=false;
        for(let i=0;i<80;i++){
          blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[apid,bpid])).rows[0].blocked;
          if(blocked)break;
          await new Promise(resolve=>setTimeout(resolve,25));
        }
        await a.query('COMMIT');
        const result=await pending;
        assert.equal(blocked,true);assert.ifError(result.error);
        const second=result.value.rows[0].receipt;
        assert.equal(first.idempotent,false);assert.equal(second.idempotent,true);assert.equal(first.event_id,second.event_id);
        await assert.rejects(close(b,'00000000-0000-0000-0000-000000000106'),/CLOSE_ORDER_NOT_IN_PROGRESS/);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_events WHERE work_order_id=$1 AND event_type='work_order_closed'",[order])).rows[0].n,1);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_closure_cost_snapshots WHERE work_order_id=$1",[order])).rows[0].n,1);
      }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
    });
    await t.test('candidate cutover: direct authenticated/service writes, old RPC and authorized atomic RPC',async()=>{
      await db.query(sql('docs/production/sql/maintenance-close-cutover-gates.review.sql'));
      await db.query(sql('scripts/fixtures/maintenance-close-real-schema-gates.sql'));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_closure_cost_snapshots WHERE organization_id='00000000-0000-0000-0000-000000000301'")).rows[0].n,1);
    });
  }finally{
    if(db)await db.end();
    await admin.query('DROP DATABASE IF EXISTS '+database+' WITH (FORCE)');
    await admin.end();
  }
});
