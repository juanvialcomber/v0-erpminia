import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||
 !/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||
 process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const dbname='motil_mb13_planning_fixture',org='00000000-0000-4000-8000-000000001300',actor='00000000-0000-4000-8000-000000001311',person='00000000-0000-4000-8000-000000001322',asset='00000000-0000-4000-8000-000000001331';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ot=(n)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
test('MB-13 isolated planning writer and two-session candidate locks',async()=>{
 const admin=new pg.Client(config);let db,a,b,created=false;await admin.connect();
 try{
  const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+dbname);created=true;
  const opts={...config,database:dbname};db=new pg.Client(opts);await db.connect();
  for(const file of ['scripts/fixtures/maintenance-planning-preview-schema.sql','docs/production/sql/maintenance-planning-writers-v2.review.sql','scripts/fixtures/maintenance-planning-preview-cases.sql'])await db.query(readFileSync(file,'utf8'));
  assert.equal((await db.query('SELECT count(*)::int n FROM public.work_order_events')).rows[0].n,1);
  assert.equal((await db.query('SELECT count(*)::int n FROM public.maintenance_resource_windows')).rows[0].n,2);
  const insert=async(id,assetId)=>db.query("INSERT INTO public.maintenance_work_orders(id,organization_id,created_by,work_order_number,status,scheduled_date,canonical_asset_id,updated_at,timer_status,total_timer_seconds) VALUES($1,$2,$3,$4,'open','2027-01-01',$5,'2026-12-25 10:00:00','idle',0)",[id,org,actor,'RACE-'+id,assetId]);
  const expected=async(id)=>(await db.query('SELECT public.mb13_expected($1) e',[id])).rows[0].e;
  a=new pg.Client(opts);b=new pg.Client(opts);await a.connect();await b.connect();
  const aid=(await a.query('SELECT pg_backend_pid() pid')).rows[0].pid,bid=(await b.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  async function begin(c){await c.query('BEGIN');await c.query('SET LOCAL ROLE service_role');await c.query("SELECT set_config('mb13.actor',$1,true)",[actor]);}
  async function race(first,second,verify){
   await begin(a);await begin(b);
   try{
    await first(a);
    const pending=second(b).then(value=>({value}),error=>({error}));
    let blocked=false;for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) blocked',[aid,bid])).rows[0].blocked;if(blocked)break;await sleep(25);}
    if(!blocked){await a.query('ROLLBACK');await pending;assert.fail('Planning writer did not observe candidate lock');}
    await a.query('COMMIT');
    const outcome=await pending;await verify(outcome);
   }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});}
  }
  const replan=(id,date,assignee,preimage)=>c=>c.query('SELECT public.motil_planning_replan_preview_v1($1,$2,$3,$4,$5) result',[org,id,date,assignee,preimage]);
  const window=(id,date)=>c=>c.query("SELECT public.motil_planning_window_preview_v1($1,'asset',$2,$3,$3,'unavailable','Race fixture') result",[org,id,date]);
  await insert(ot(1351),null);await insert(ot(1352),null);
  await race(replan(ot(1351),'2027-01-02',person,await expected(ot(1351))),replan(ot(1352),'2027-01-02',person,await expected(ot(1352))),outcome=>assert.match(outcome.error?.message||'',/PLANNING_PERSON_DOUBLE_BOOKED/));
  await insert(ot(1353),asset);
  await race(window(asset,'2027-01-03'),replan(ot(1353),'2027-01-03',null,await expected(ot(1353))),outcome=>assert.match(outcome.error?.message||'',/PLANNING_RESOURCE_UNAVAILABLE/));
  await insert(ot(1354),asset);
  await race(replan(ot(1354),'2027-01-04',null,await expected(ot(1354))),window(asset,'2027-01-04'),async outcome=>{
    assert.ifError(outcome.error);assert.equal(outcome.value.rows[0].result.conflictCount,1);
    await b.query('COMMIT');
  });
  await insert(ot(1355),null);
  // Fixture-only competing status transition; verifies parent lock and recheck.
  await race(c=>c.query("UPDATE public.maintenance_work_orders SET status='completed' WHERE id=$1",[ot(1355)]),replan(ot(1355),'2027-01-05',null,await expected(ot(1355))),outcome=>assert.match(outcome.error?.message||'',/PLANNING_ORDER_NOT_REPLANNABLE/));
 }finally{
  for(const client of [a,b,db])if(client)await client.end();
  try{if(created)await admin.query('DROP DATABASE '+dbname+' WITH (FORCE)');}finally{await admin.end();}
 }
});

