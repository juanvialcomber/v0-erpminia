import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,statSync,realpathSync} from 'node:fs';import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory()) throw Error('Refusing non-disposable PostgreSQL cluster');
const cfg={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb12_external_fixture',read=p=>readFileSync(p,'utf8'),org='00000000-0000-0000-0000-000000005001',actor='00000000-0000-0000-0000-000000005002',ot=n=>'00000000-0000-0000-0000-0000000050'+String(n).padStart(2,'0');
const write=(c,n,amount,status='approved')=>c.query("SELECT public.motil_add_external_service_preview_v1($1,$2,'Proveedor QA','Servicio QA',NULL,current_date,$3,$4,NULL) AS data",[org,ot(n),amount,status]);
const get=(c,n)=>c.query('SELECT * FROM public.get_work_order_cost_summary($1,$2)',[org,ot(n)]).then(x=>x.rows[0]);
const head='00000000-0000-0000-0000-000000005007';
const login=(c,acting=actor)=>c.query("SELECT set_config('mb09.actor',$1,false)",[acting]);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('MB12 coordinated external-cost proposal on native PostgreSQL',async()=>{
 const root=new pg.Client(cfg);await root.connect();let db,created=false;
 try{
  const env=(await root.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
  assert.equal(env.db,'postgres');assert.equal(env.local_socket,true);assert.equal(realpathSync(env.dir),realpathSync(socket+'/../data'));
  await root.query('CREATE DATABASE '+database);created=true;db=new pg.Client({...cfg,database});await db.connect();
  await db.query(read('scripts/fixtures/maintenance-external-cost-cutover-schema.sql'));
  const base=read('docs/production/sql/maintenance-plan-runtime-writers-v2.review.sql');
  const helper=base.slice(base.indexOf('CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1'),base.indexOf('CREATE OR REPLACE FUNCTION public.motil_complete_standard_plan_step_preview_v2'));
  assert.ok(helper.startsWith('CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1'));
  await db.query(helper);
  await db.query('REVOKE ALL ON FUNCTION public.motil_lock_execution_writer_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION public.motil_lock_execution_writer_v1(uuid,uuid) TO service_role;');
  const workshop=read('docs/production/sql/maintenance-workshop-scope-v2.review.sql');
  const guard=workshop.slice(workshop.indexOf('CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1'),workshop.indexOf('-- Exact preimage guards'));
  assert.ok(guard.startsWith('CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1'));
  await db.query(guard);
  // Exact MB11 preimage tuple for the one helper installed in this focused fixture.
  await db.query(read('scripts/fixtures/maintenance-external-cost-workshop-preimage.sql'));
  await db.query(read('docs/production/sql/maintenance-external-writer-v2.review.sql'));
  const snapshotBefore=(await db.query('SELECT to_jsonb(s) AS j FROM work_order_closure_cost_snapshots s ORDER BY closure_sequence')).rows;
  await login(db);await db.query('SET ROLE service_role');
  await assert.rejects(write(db,11,300),{code:'55000',message:'EXTERNAL_COST_CUTOVER_REQUIRED'});
  await login(db,head);
  await assert.rejects(write(db,11,300),{code:'42501',message:'CLOSE_WORKSHOP_DENIED'});
  await assert.rejects(write(db,12,200),{code:'55000',message:'EXTERNAL_COST_CUTOVER_REQUIRED'});
  await db.query('RESET ROLE');
  await db.query(read('docs/production/sql/maintenance-external-cost-cutover-v1.review.sql'));
  await db.query('SET ROLE service_role');await login(db);
  await login(db,head);
  await assert.rejects(write(db,11,300),{code:'42501',message:'CLOSE_WORKSHOP_DENIED'});
  const canonical=(await write(db,12,200)).rows[0].data;assert.equal(canonical.created_by,head);
  await login(db);assert.equal((await get(db,12)).total_cost,'200');
  await write(db,11,300);assert.equal((await get(db,11)).total_cost,null);
  assert.equal((await get(db,13)).total_cost,'29');assert.equal((await get(db,14)).total_cost,null);
  await assert.rejects(db.query("INSERT INTO work_order_external_services(organization_id,work_order_id,amount) VALUES($1,$2,1)",[org,ot(12)]),{code:'42501'});
  await assert.rejects(db.query("UPDATE maintenance_work_orders SET external_cost=0 WHERE id=$1",[ot(11)]),{code:'55000'});
  await assert.rejects(write(db,13,1),{code:'55000'});
  await assert.rejects(write(db,12,-1),{code:'22023'});
  assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_external_services WHERE work_order_id=$1 AND created_by=$2",[ot(11),head])).rows[0].n,0);
  await db.query('RESET ROLE');
  assert.equal((await db.query('SELECT external_cost FROM maintenance_work_orders WHERE id=$1',[ot(11)])).rows[0].external_cost,'300');
  const totals=(await db.query('SELECT work_order_cost,total_operational_cost,unresolved_work_order_count FROM intelligence.cost_center_financials JOIN intelligence.finance_overview USING(organization_id) WHERE cost_center_code=\'M1\''.replace('unresolved_work_order_count','cost_center_financials.unresolved_work_order_count'))).rows[0];
  assert.equal(totals.work_order_cost,null);assert.equal(totals.total_operational_cost,null);
  assert.deepEqual((await db.query('SELECT to_jsonb(s) AS j FROM work_order_closure_cost_snapshots s ORDER BY closure_sequence')).rows,snapshotBefore);
  // Simulate the same parent lock used by MB10 closure; no app close RPC in this focused fixture.
  if(process.env.MOTIL_MB12_TEST_CONCURRENCY==='1'){
   for(const closeFirst of [true,false]){
    const c1=new pg.Client({...cfg,database}),c2=new pg.Client({...cfg,database});await c1.connect();await c2.connect();
    try{
     await login(c1);await login(c2);await c1.query('SET ROLE service_role');await c2.query('SET ROLE service_role');const id=ot(closeFirst?15:12);
     await c1.query('BEGIN');
     if(closeFirst){await c1.query('SELECT id FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[id]);await c1.query("UPDATE maintenance_work_orders SET status='completed' WHERE id=$1",[id]);}
     else await write(c1,12,17);
     const bpid=(await c2.query('SELECT pg_backend_pid() AS id')).rows[0].id,apid=(await c1.query('SELECT pg_backend_pid() AS id')).rows[0].id;
     const waiting=(closeFirst?write(c2,15,19):c2.query('SELECT id FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[id])).then(data=>({data}),error=>({error}));
     let blocked=false;for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS b',[apid,bpid])).rows[0].b;if(blocked)break;await sleep(25);}assert.ok(blocked);
     await c1.query('COMMIT');const res=await waiting;
     if(closeFirst){assert.equal(res.error?.code,'55000');assert.equal((await db.query('SELECT count(*)::int AS n FROM work_order_external_services WHERE work_order_id=$1',[id])).rows[0].n,0);}else{assert.ok(res.data);assert.equal((await get(db,12)).total_cost,'217');}
    }finally{await c1.query('ROLLBACK').catch(()=>{});await c1.end();await c2.end();}
   }
  }
 }finally{if(db)await db.end();if(created)await root.query('DROP DATABASE '+database+' WITH (FORCE)');await root.end();}
});

