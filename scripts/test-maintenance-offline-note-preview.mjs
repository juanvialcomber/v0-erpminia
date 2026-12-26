import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,statSync,realpathSync} from 'node:fs';import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory()) throw Error('Refusing non-disposable PostgreSQL cluster');
const cfg={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000},database='motil_mb13_offline_fixture';
const read=p=>readFileSync(p,'utf8');
const org='00000000-0000-0000-0000-000000005001',actor='00000000-0000-0000-0000-000000005002',ot=n=>'00000000-0000-0000-0000-0000000050'+String(n).padStart(2,'0');
const append=(client,order,operation,stamp)=>client.query("SELECT public.motil_append_offline_note_preview_v1($1,$2,$3,'Concurrency QA',$4) AS data",[org,order,operation,stamp]);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
test('MB13 offline evidence on disposable native PostgreSQL',async()=>{
 const admin=new pg.Client(cfg);await admin.connect();let db,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL AS local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(socket+'/../data'));
  await admin.query('CREATE DATABASE '+database);created=true;db=new pg.Client({...cfg,database});await db.connect();
  // Reuse the exact MB12 isolated schema; only its hard database guard differs.
  const fixture=read('scripts/fixtures/maintenance-external-cost-cutover-schema.sql').replace("current_database()<>'motil_mb12_external_fixture'","current_database()<>'motil_mb13_offline_fixture'");
  assert.match(fixture,/current_database\(\)<>'motil_mb13_offline_fixture'/);
  await db.query(fixture);
  await db.query(read('scripts/fixtures/maintenance-offline-note-schema.sql'));
  const workshop=read('docs/production/sql/maintenance-workshop-scope-v2.review.sql');
  const guard=workshop.slice(workshop.indexOf('CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1'),workshop.indexOf('-- Exact preimage guards'));
  assert.ok(guard.startsWith('CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1'));
  await db.query(guard);await db.query(read('docs/production/sql/maintenance-offline-note-writer-v1.review.sql'));
  assert.equal((await db.query('SELECT public.motil_offline_note_preview_ready_v1() AS okay')).rows[0].okay,false);
  await assert.rejects(append(db,ot(12),crypto.randomUUID(),new Date().toISOString()),{code:'55000',message:'CLOSE_PREVIEW_UNAVAILABLE'});
  // Fixture only: enable the candidate after confirming the default is disabled.
  await db.query("CREATE OR REPLACE FUNCTION public.motil_offline_note_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$");
  const before=(await db.query('SELECT to_jsonb(s) AS j FROM work_order_closure_cost_snapshots s ORDER BY closure_sequence')).rows;
  await db.query(read('scripts/fixtures/maintenance-offline-note-cases.sql'));
  assert.equal((await db.query("SELECT count(*)::int AS n FROM work_order_events WHERE source_table='motil_offline_note'")).rows[0].n,2);
  if(process.env.MOTIL_MB13_TEST_CONCURRENCY==='1'){
   for(const closeFirst of [true,false]){
    const a=new pg.Client({...cfg,database}),b=new pg.Client({...cfg,database});await a.connect();await b.connect();
    try{
     for(const c of [a,b]){await c.query('SET ROLE service_role');await c.query("SELECT set_config('mb09.actor',$1,false)",[actor]);}
     const order=ot(closeFirst?15:12),operation=crypto.randomUUID(),stamp=new Date().toISOString();
     const apid=(await a.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
     await a.query('BEGIN');
     if(closeFirst){await a.query('SELECT id FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[order]);await a.query("UPDATE maintenance_work_orders SET status='completed' WHERE id=$1",[order]);}
     else await append(a,order,operation,stamp);
     const pending=(closeFirst?append(b,order,operation,stamp):b.query('SELECT id FROM maintenance_work_orders WHERE id=$1 FOR UPDATE',[order])).then(data=>({data}),error=>({error}));
     let blocked=false;for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS b',[apid,bpid])).rows[0].b;if(blocked)break;await wait(25);}assert.ok(blocked);
     await a.query('COMMIT');const result=await pending;
     if(closeFirst){assert.equal(result.error?.message,'OFFLINE_NOTE_ORDER_CLOSED');assert.equal((await db.query('SELECT count(*)::int AS n FROM work_order_events WHERE source_record_id=$1',[operation])).rows[0].n,0);}
     else{assert.ok(result.data);assert.equal((await db.query('SELECT count(*)::int AS n FROM work_order_events WHERE source_record_id=$1',[operation])).rows[0].n,1);}
    }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
   }
  }
  assert.deepEqual((await db.query('SELECT to_jsonb(s) AS j FROM work_order_closure_cost_snapshots s ORDER BY closure_sequence')).rows,before);
 }finally{if(db)await db.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});

