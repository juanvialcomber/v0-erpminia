import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import process from 'node:process';
import pg from 'pg';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const org=uid(1),mechanic=uid(2),reviewer=uid(3),reviewer2=uid(4),person=uid(5),asset=uid(6),center=uid(7);
const stamp='2026-12-28T15:00:00Z';
const dbName='motil_technical_close_reconcile_ci';
const conn=database=>new pg.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:process.env.PGUSER,database,ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});
const settled=p=>p.then(value=>({value}),error=>({error}));
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const rpc=(client,fixture,actor,request,action,payload)=>client.query(
 'select public.motil_reconcile_technical_close_v1($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::uuid,$6::text,$7::jsonb) r',
 [org,fixture.id,actor,fixture.close,uid(request),action,JSON.stringify(payload)]);
async function identity(client,actor){
 await client.query('set role service_role');
 await client.query("select set_config('fixture.actor',$1,false)",[actor]);
}
async function waitForLock(admin,pid){
 for(let attempt=0;attempt<100;attempt++){
  const result=await admin.query("select exists(select 1 from pg_stat_activity where pid=$1 and wait_event_type='Lock') waiting",[pid]);
  if(result.rows[0].waiting)return;
  await delay(40);
 }
 assert.fail('second PostgreSQL session did not wait on the locked work order');
}
async function fixture(db,n,withTime=false){
 const id=uid(n);
 await db.query(`insert into maintenance_work_orders(id,organization_id,canonical_asset_id,cost_center_id,assigned_person_id,created_by,status,work_type,closed_by,closed_at,created_at,start_date,timer_status,timer_start_time,total_timer_seconds,total_timer_minutes,actual_duration_hours,updated_at)
  values($1,$2,$3,$4,$5,$6,'completed','general',$6,$7,'2026-12-28T06:00Z','2026-12-28','idle',null,120,2,120::numeric/3600,now())`,[id,org,asset,center,person,mechanic,stamp]);
 let timer=null;
 if(withTime){
  const e=await db.query(`insert into work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,payload)
   values($1,$2,$3,'timer_pause','2026-12-28T14:00Z',$4,'{"requires_time_review":true,"unverified_start":"2026-12-28T12:00Z","unverified_end":"2026-12-28T14:00Z"}'::jsonb) returning id`,[org,id,asset,mechanic]);
  timer=e.rows[0].id;
 }
 const e=await db.query(`insert into work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,payload)
  values($1,$2,$3,'work_order_closed',$4,$5,'{"technical_close":true,"previous_closure_sequence":0}'::jsonb) returning id`,[org,id,asset,stamp,mechanic]);
 await db.query("insert into work_order_final_cost_v1 values($1,$2,false,'none',0,0,0,0,0,10,20,0,0,0,30,0,0,null)",[org,id]);
 return {id,close:e.rows[0].id,timer};
}
async function confirmCost(db,fixture){
 const r=await db.query(`select (select count(*)::int from work_order_closure_cost_snapshots where work_order_id=$1) snapshots,
  (select count(*)::int from work_order_events where work_order_id=$1 and event_type='technical_close_cost_finalized') receipts,
  (select max(closure_sequence) from work_order_closure_cost_snapshots where work_order_id=$1) sequence,
  (select status from maintenance_work_orders where id=$1) status,
  (select timer_status from maintenance_work_orders where id=$1) timer`,[fixture.id]);
 assert.deepEqual(r.rows[0],{snapshots:1,receipts:1,sequence:1,status:'completed',timer:'idle'});
}
test('real PostgreSQL: identical retry, distinct request, rollback and role fences for technical-close reconciliation',async()=>{
 assert.equal(process.env.MOTIL_AVAILABILITY_TEST_MODE,'ephemeral-local');
 assert.match(process.env.PGHOST??'',/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/);
 assert.equal(process.env.PGDATABASE,'postgres');
 const admin=conn('postgres');
 await admin.connect();
 let setup,a,b,created=false;
 try {
  assert.equal((await admin.query('select inet_server_addr() is null as local')).rows[0].local,true);
  await admin.query('create database '+dbName);created=true;
  setup=conn(dbName);a=conn(dbName);b=conn(dbName);
  await Promise.all([setup.connect(),a.connect(),b.connect()]);
  assert.equal((await setup.query('select inet_server_addr() is null as local')).rows[0].local,true);
  await setup.query(await read('scripts/fixtures/maintenance-technical-close-reconciliation-schema.sql'));
  await setup.query(await read('supabase/migrations/20261228174200_technical_close_reconciliation.sql'));
  await setup.query(await read('supabase/migrations/20261229150000_technical_close_reconciliation_motil_primary.sql'));
  await setup.query(`grant usage on schema public to service_role;
   grant select,insert,update on all tables in schema public to service_role;
   revoke update on work_order_events,asset_runtime_readings,work_order_closure_cost_snapshots from service_role;
   grant usage,select on all sequences in schema public to service_role;
   alter table work_order_events enable row level security;
   alter table asset_runtime_readings enable row level security;
   alter table work_order_closure_cost_snapshots enable row level security;`);
  assert.equal((await setup.query("select rolbypassrls from pg_roles where rolname='service_role'")).rows[0].rolbypassrls,true);
  for(const [id,pid,name] of [[mechanic,person,'Mecánico'],[reviewer,uid(8),'Ariel López'],[reviewer2,uid(9),'Mauricio Astudillo']]){
   await setup.query("insert into profiles values($1,$2,'active')",[id,org]);
   await setup.query("insert into people values($1,$2,$3,'active',$4)",[pid,org,id,name]);
   if(id===reviewer||id===reviewer2)await setup.query("insert into user_roles values($1,$2,'jefe_mantencion')",[org,id]);
  }
  const x=await fixture(setup,20),y=await fixture(setup,21),z=await fixture(setup,22,true);
  const payload={evidence_note:'control de costos respaldado'};
  await identity(a,reviewer);await identity(b,reviewer);
  await a.query('begin');
  const first=(await rpc(a,x,reviewer,100,'finalize_cost',payload)).rows[0].r;
  const duplicate=settled(rpc(b,x,reviewer,100,'finalize_cost',payload));
  await waitForLock(setup,b.processID);
  await a.query('commit');
  const retry=await duplicate;
  assert.equal(retry.error,undefined);
  assert.equal(first.idempotent,false);
  assert.equal(retry.value.rows[0].r.idempotent,true);
  assert.equal(first.event_id,retry.value.rows[0].r.event_id);
  await confirmCost(setup,x);
  await identity(b,reviewer2);
  await a.query('begin');
  await rpc(a,y,reviewer,101,'finalize_cost',payload);
  const conflict=settled(rpc(b,y,reviewer2,102,'finalize_cost',payload));
  await waitForLock(setup,b.processID);
  await a.query('commit');
  assert.equal((await conflict).error?.code,'55000');
  await confirmCost(setup,y);
  const proof={timer_event_id:String(z.timer),resolution:'verified',verified_seconds:60,evidence_note:'registro de turno firmado'};
  await identity(b,reviewer);
  await a.query('begin');
  assert.equal((await rpc(a,z,reviewer,103,'resolve_time',proof)).rows[0].r.result.consolidated_seconds,180);
  const afterRollback=settled(rpc(b,z,reviewer,103,'resolve_time',proof));
  await waitForLock(setup,b.processID);
  await a.query('rollback');
  const resumed=await afterRollback;
  assert.equal(resumed.error,undefined);
  assert.equal(resumed.value.rows[0].r.idempotent,false);
  const result=await setup.query(`select total_timer_seconds,status,timer_status,timer_start_time,
   (select count(*)::int from work_order_events where work_order_id=$1 and event_type='technical_close_time_resolved') receipts
   from maintenance_work_orders where id=$1`,[z.id]);
  assert.deepEqual(result.rows[0],{total_timer_seconds:180,status:'completed',timer_status:'idle',timer_start_time:null,receipts:1});
  await a.query('reset role');await a.query('set role authenticated');
  await assert.rejects(rpc(a,z,reviewer,104,'finalize_cost',payload),err=>err.code==='42501');
  await a.query('reset role');
  await identity(a,mechanic);
  await assert.rejects(rpc(a,z,mechanic,105,'finalize_cost',payload),err=>err.code==='42501');

  // Replay the deployed #695 stale/direct close writers, not a synthetic timestamp.
  const original=await read('supabase/migrations/20261228150954_assigned_timer_execution.sql');
  function exactWriter(name){
   const start=original.indexOf('create or replace function public.'+name+'(');
   const end=original.indexOf('end; $$;',start);
   assert(start>=0&&end>start,'missing exact #695 writer '+name);
   return original.slice(start,end+'end; $$;'.length);
  }
  await setup.query(exactWriter('motil_assigned_timer_action_v1'));
  await setup.query(exactWriter('motil_assigned_technical_close_v1'));
  await setup.query('revoke all on function public.motil_assigned_timer_action_v1(uuid,uuid,text,uuid,text,text) from public,anon,authenticated; grant execute on function public.motil_assigned_timer_action_v1(uuid,uuid,text,uuid,text,text) to service_role; revoke all on function public.motil_assigned_technical_close_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated; grant execute on function public.motil_assigned_technical_close_v1(uuid,uuid,uuid,uuid) to service_role;');
  const directId=uid(23);
  await setup.query(`insert into maintenance_work_orders(id,organization_id,canonical_asset_id,cost_center_id,assigned_person_id,created_by,status,work_type,created_at,start_date,timer_status,timer_start_time,total_timer_seconds,total_timer_minutes,actual_duration_hours,updated_at)
    values($1,$2,$3,$4,$5,$6,'in_progress','general',now()-interval '15 hours',null,'running',now()-interval '13 hours',120,2,120::numeric/3600,now())`,[directId,org,asset,center,person,mechanic]);
  await a.query('begin');
  await a.query('select pg_sleep(0.02)');
  const direct=(await a.query('select public.motil_assigned_technical_close_v1($1,$2,$3,$4) r',[org,directId,mechanic,uid(106)])).rows[0].r;
  await a.query('commit');
  const directTime=await setup.query(`select e.id,(e.payload->>'unverified_end')::timestamptz>w.closed_at later_than_tx_close,
    c.payload->>'time_review_required' required
    from work_order_events e join maintenance_work_orders w on w.id=e.work_order_id
    join work_order_events c on c.work_order_id=w.id and c.id=$2 where e.work_order_id=$1 and e.event_type='timer_terminate'`,[directId,direct.event_id]);
  assert.equal(directTime.rows[0].later_than_tx_close,true);
  assert.equal(directTime.rows[0].required,'true');
  await identity(b,reviewer);
  const actualFixture={id:directId,close:String(direct.event_id),timer:directTime.rows[0].id};
  const actualResult=(await rpc(b,actualFixture,reviewer,107,'resolve_time',{timer_event_id:String(actualFixture.timer),resolution:'verified',verified_seconds:60,evidence_note:'registro de turno respaldado'})).rows[0].r;
  assert.equal(actualResult.result.consolidated_seconds,180);
  const directState=(await setup.query('select status,timer_status,timer_start_time,total_timer_seconds from maintenance_work_orders where id=$1',[directId])).rows[0];
  assert.deepEqual(directState,{status:'completed',timer_status:'idle',timer_start_time:null,total_timer_seconds:180});

 } finally {
  for(const client of [a,b,setup])if(client)await client.end().catch(()=>{});
  if(created)await admin.query('drop database '+dbName+' with (force)').catch(()=>{});
  await admin.end();
 }
});
