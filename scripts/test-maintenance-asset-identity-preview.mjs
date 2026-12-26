import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const dbname='motil_mb14_asset_identity_fixture';
const ot=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=ot(1400),actor=ot(1411),asset=ot(1431),sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('MB-14 isolated asset identity and candidate parent-lock races',async()=>{
 const admin=new pg.Client(config);let db,a,b,created=false;await admin.connect();
 try{
  const proof=(await admin.query("SELECT current_database() AS db,current_setting('data_directory') AS dir,inet_server_addr() IS NULL local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+dbname);created=true;
  const opts={...config,database:dbname};db=new pg.Client(opts);await db.connect();
  for(const file of ['scripts/fixtures/maintenance-asset-identity-preview-schema.sql','docs/production/sql/maintenance-asset-identity-resolution-v2.review.sql','scripts/fixtures/maintenance-asset-identity-preview-cases.sql'])await db.query(readFileSync(file,'utf8'));
  const count=async()=> (await db.query("SELECT count(*)::int n FROM public.work_order_events WHERE event_type='asset_identity_resolved'")).rows[0].n;
  assert.equal(await count(),2);
  assert.equal((await db.query('SELECT count(*)::int n FROM public.maintenance_work_orders WHERE canonical_asset_id IS NOT NULL')).rows[0].n,2);
  a=new pg.Client(opts);b=new pg.Client(opts);await a.connect();await b.connect();
  const aid=(await a.query('SELECT pg_backend_pid() pid')).rows[0].pid,bid=(await b.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  async function begin(c){await c.query('BEGIN');await c.query('SET LOCAL ROLE service_role');await c.query("SELECT set_config('mb14.actor',$1,true)",[actor]);}
  async function race(first,second,verify){
   await begin(a);await begin(b);
   try{
    await first(a);
    const pending=second(b).then(value=>({value}),error=>({error}));
    let blocked=false;for(let i=0;i<80;i++){blocked=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) blocked',[aid,bid])).rows[0].blocked;if(blocked)break;await sleep(25);}
    if(!blocked){await a.query('ROLLBACK');await pending;assert.fail('Identity writer did not observe parent lock');}
    await a.query('COMMIT');await verify(await pending);
   }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});}
  }
  const expected=async(id)=>(await db.query('SELECT public.mb14_expected($1) e',[id])).rows[0].e;
  const resolve=(id,preimage)=>c=>c.query('SELECT public.motil_resolve_missing_work_order_asset_identity_preview_v2($1,$2,$3,$4,$5,$6,$7,$8) result',[org,id,asset,randomUUID(),preimage,'existing_canonical_reference','canonical.assets/'+asset,'Verified fixture evidence']);
  const id=ot(1455),preimage=await expected(id);
  await race(resolve(id,preimage),resolve(id,preimage),outcome=>assert.match(outcome.error?.message||'',/ASSET_IDENTITY_ALREADY_RESOLVED/));
  assert.equal(await count(),3);
  const snapshotId=ot(1456);
  await race(c=>c.query('INSERT INTO public.work_order_closure_cost_snapshots(work_order_id) VALUES($1)',[snapshotId]),resolve(snapshotId,await expected(snapshotId)),outcome=>assert.match(outcome.error?.message||'',/ASSET_IDENTITY_SNAPSHOT_EXISTS/));
  assert.equal(await count(),3);
 }finally{
  for(const client of [a,b,db])if(client)await client.end();
  try{if(created)await admin.query('DROP DATABASE '+dbname+' WITH (FORCE)');}finally{await admin.end();}
 }
});

