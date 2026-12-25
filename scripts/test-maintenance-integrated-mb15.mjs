import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {dirname} from 'node:path';
import pg from 'pg';

const socket=process.env.PGHOST??'';
if(process.env.MOTIL_AVAILABILITY_TEST_MODE!=='ephemeral-local'||!/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/.test(socket)||process.env.PGPORT!=='54329'||process.env.PGDATABASE!=='postgres'||!process.env.PGUSER||process.env.DATABASE_URL||process.env.PGPASSWORD||process.env.PGSERVICE||!statSync(socket).isDirectory())throw Error('Refusing non-disposable PostgreSQL cluster');
const config={host:socket,port:54329,user:process.env.PGUSER,database:'postgres',ssl:false,connectionTimeoutMillis:5000};
const database='motil_mb15_integrated_'+crypto.randomUUID().replaceAll('-','').slice(0,12);
const org='00000000-0000-0000-0000-000000001501',actor='00000000-0000-0000-0000-000000001502',person='00000000-0000-0000-0000-000000001503',asset='00000000-0000-0000-0000-000000001504';
const sql=p=>readFileSync(p,'utf8');
async function asService(c){
 await c.query('SET ROLE service_role');
 await c.query("SELECT set_config('mb09.actor',$1,false)",[actor]);
 await c.query("SET statement_timeout='12s'");
}
const generate=(c,s)=>c.query('SELECT motil_generate_preventive_preview_v1($1,$2,$3,$4,false) r',[org,s,actor,person]).then(r=>r.rows[0].r);
const toggle=(c,s)=>c.query('SELECT motil_set_preventive_schedule_enabled_preview_v2($1,$2,$3,true,false) r',[org,actor,s]).then(r=>r.rows[0].r);
const schedule=async c=>(await c.query("SELECT motil_create_preventive_schedule_preview_v2($1,$2,$3,'Synthetic race schedule',NULL,30,NULL,current_date,1,'medium') id",[org,actor,asset])).rows[0].id;
async function race(observer,first,second){
 const a=new pg.Client({...config,database}),b=new pg.Client({...config,database});
 await a.connect();await b.connect();
 try{
  await asService(a);await asService(b);
  const apid=(await a.query('SELECT pg_backend_pid() pid')).rows[0].pid,bpid=(await b.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  await a.query('BEGIN');const winner=await first(a);
  const pending=second(b).then(value=>({value}),error=>({error}));
  let blocked=false;
  for(let i=0;i<100;i++){blocked=(await observer.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) blocked',[apid,bpid])).rows[0].blocked;if(blocked)break;await new Promise(r=>setTimeout(r,25));}
  assert.equal(blocked,true,'second service-role writer must actually block');
  await a.query('COMMIT');return {winner,...await pending};
 }finally{await a.query('ROLLBACK').catch(()=>{});await a.end();await b.end();}
}
test('MB15 combined review installation and direct-service fence, disposable database only',async t=>{
 const admin=new pg.Client(config);await admin.connect();let c,created=false;
 try{
  const proof=(await admin.query("SELECT current_database() db,current_setting('data_directory') dir,inet_server_addr() IS NULL local_socket")).rows[0];
  assert.equal(proof.db,'postgres');assert.equal(proof.local_socket,true);assert.equal(realpathSync(proof.dir),realpathSync(dirname(socket)+'/data'));
  await admin.query('CREATE DATABASE '+database);created=true;c=new pg.Client({...config,database});await c.connect();
  const files=JSON.parse(sql('scripts/fixtures/maintenance-combined-mb15-install.json'));
  assert.ok(files.every(p=>/^scripts\/fixtures\/[^/]+\.sql$|^docs\/production\/sql\/[^/]+\.review\.sql$/.test(p)));
  for(const file of files)await c.query(sql(file));
  await t.test('all candidates install in one database; exact preimages, roles, fixture-only close and real recurrence',async()=>{
   const receipts=[];const onNotice=n=>{if(n.message?.startsWith('MB15 PASS '))receipts.push(n.message);};
   c.on('notice',onNotice);
   try{await c.query(sql('scripts/fixtures/maintenance-combined-mb15-cases.sql'));}finally{c.off('notice',onNotice);}
   assert.equal(receipts.length,6);for(const r of receipts)t.diagnostic(r);
  });
  await t.test('service generation wins; racing toggle cannot disable the new linked OT',async()=>{
   await asService(c);const s=await schedule(c);await c.query('RESET ROLE');
   const r=await race(c,a=>generate(a,s),b=>toggle(b,s));
   assert.equal(r.error?.message,'PREVENTIVE_POINTER_CHANGED');
   const row=(await c.query('SELECT enabled,generated_work_order_id FROM preventive_maintenance_schedules WHERE id=$1',[s])).rows[0];
   assert.equal(row.enabled,true);assert.equal(row.generated_work_order_id,r.winner.workOrderId);
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE source_record_id=$1 AND event_type='created_from_schedule'",[s])).rows[0].n,1);
  });
  await t.test('service toggle wins; racing generation observes disabled schedule and writes nothing',async()=>{
   await asService(c);const s=await schedule(c);await c.query('RESET ROLE');
   const r=await race(c,a=>toggle(a,s),b=>generate(b,s));
   assert.equal(r.winner.enabled,false);assert.equal(r.error?.message,'PREVENTIVE_DISABLED');
   const row=(await c.query('SELECT enabled,generated_work_order_id FROM preventive_maintenance_schedules WHERE id=$1',[s])).rows[0];
   assert.deepEqual(row,{enabled:false,generated_work_order_id:null});
   assert.equal((await c.query("SELECT count(*)::int n FROM work_order_events WHERE source_record_id=$1 AND event_type='created_from_schedule'",[s])).rows[0].n,0);
  });
  await t.test('installation enforces unique generated order pointer even for privileged fixture writer',async()=>{
   await assert.rejects(()=>c.query("UPDATE preventive_maintenance_schedules SET generated_work_order_id=(SELECT generated_work_order_id FROM preventive_maintenance_schedules WHERE generated_work_order_id IS NOT NULL LIMIT 1) WHERE generated_work_order_id IS NULL"),e=>e.code==='23505');
  });
 }finally{if(c)await c.end();if(created)await admin.query('DROP DATABASE '+database+' WITH (FORCE)');await admin.end();}
});
