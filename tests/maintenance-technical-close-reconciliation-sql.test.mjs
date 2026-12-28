import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const db=new PGlite();
const u=(n)=>String(n).padStart(8,'0')+'-0000-4000-8000-000000000000';
const org=u(1),otherOrg=u(2),wo=u(3),asset=u(4),center=u(5),mechanic=u(6),reviewer=u(7),otherReviewer=u(8),stranger=u(9),person=u(10),rPerson=u(11),otherRPerson=u(12),sPerson=u(13),reading=u(14),otherReading=u(15),schedule=u(16),oldReading=u(18),conflictingReading=u(19);
const stamp='2026-12-28T15:00:00Z';
const sql=await readFile(new URL('../supabase/migrations/20261228174200_technical_close_reconciliation.sql',import.meta.url),'utf8');
await db.exec('create role anon; create role authenticated; create role service_role;');
await db.exec(await readFile(new URL('../scripts/fixtures/maintenance-technical-close-reconciliation-schema.sql',import.meta.url),'utf8'));
await db.exec(sql);
await db.exec(`grant usage on schema public to service_role; grant select,insert,update on all tables in schema public to service_role; revoke update on work_order_events, asset_runtime_readings,work_order_closure_cost_snapshots from service_role; grant usage,select on all sequences in schema public to service_role;`);
for(const [id,pid,name] of [[mechanic,person,'Mecánico'],[reviewer,rPerson,'Ariel López'],[otherReviewer,otherRPerson,'Mauricio Astudillo'],[stranger,sPerson,'Jefe no autorizado']]){
 await db.query('insert into profiles values ($1,$2,$3)',[id,org,'active']);
 await db.query('insert into people values ($1,$2,$3,$4,$5)',[pid,org,id,'active',name]);
}
await db.query("insert into maintenance_work_orders(id,organization_id,canonical_asset_id,cost_center_id,assigned_person_id,created_by,status,work_type,closed_by,closed_at,created_at,start_date,timer_status,timer_start_time,total_timer_seconds,total_timer_minutes,actual_duration_hours,updated_at) values($1,$2,$3,$4,$5,$6,'completed','corrective',$6,$7,$8,'2026-12-28','idle',null,120,2,120::numeric/3600,now())",[wo,org,asset,center,person,mechanic,stamp,'2026-12-28T06:00:00Z']);
async function event(kind,at,payload,actor=mechanic){let x=await db.query('insert into work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,payload) values ($1,$2,$3,$4,$5,$6,$7::jsonb) returning id',[org,wo,asset,kind,at,actor,JSON.stringify(payload)]);return String(x.rows[0].id)}
const previous=await event('work_order_closed','2026-12-27T12:00:00Z',{technical_close:false});
const stale=await event('timer_pause','2026-12-28T13:00:00Z',{requires_time_review:true,unverified_start:'2026-12-28T08:00:00Z',unverified_end:'2026-12-28T13:00:00Z'});
const unknown=await event('timer_terminate','2026-12-28T15:00:00Z',{requires_time_review:true,unverified_start:null,unverified_end:stamp});
await event('preventive_meter_review_required',stamp,{schedule_id:schedule,previous_due_meter:1050,requires_review:true});
const close=await event('work_order_closed',stamp,{technical_close:true,previous_closure_sequence:1,time_review_required:true});
await db.query('insert into asset_runtime_readings values($1,$2,$3,1100,$4,$5)',[reading,org,asset,'2026-12-28T14:00:00Z','2026-12-28T18:00:00Z']);
await db.query('insert into asset_runtime_readings values($1,$2,$3,1100,$4,$4)',[otherReading,otherOrg,asset,stamp]);
await db.query('insert into asset_runtime_readings values($1,$2,$3,950,$4,$4)',[oldReading,org,asset,'2026-12-27T11:00:00Z']);
await db.query('insert into asset_runtime_readings values($1,$2,$3,1090,$4,$4)',[conflictingReading,org,asset,'2026-12-28T12:00:00Z']);
await db.query('insert into preventive_maintenance_schedules values($1,$2,$3,$4,true,100,1050,950,null,1120,now())',[schedule,org,asset,wo]);
await db.query('insert into work_order_closure_cost_snapshots(organization_id,work_order_id,closure_sequence,total_cost) values($1,$2,1,500)',[org,wo]);
await db.query("insert into work_order_runtime_evidence(organization_id,work_order_id,canonical_asset_id,evidence_status,unavailable_reason,recorded_by,recorded_at,updated_at) values($1,$2,$3,'not_available','Sin lectura',$4,now(),now())",[org,wo,asset,mechanic]);
assert.equal((await db.query('select count(*)::int n from maintenance_cost_intelligence_base_v1')).rows[0].n,0);
await db.query("insert into work_order_final_cost_v1 values($1,$2,false,'none',0,0,0,0,0,10,20,0,0,0,30,0,0,null)",[org,wo]);
async function rpc(actor,request,action,payload,cycle=close,tenant=org){
 await db.query("select set_config('fixture.actor',$1,false)",[actor]);
 await db.exec('set role service_role');
 try {const x=await db.query("select public.motil_reconcile_technical_close_v1($1,$2,$3,$4::bigint,$5,$6,$7::jsonb) r",[tenant,wo,actor,cycle,u(request),action,JSON.stringify(payload)]);
 return x.rows[0].r;} finally {await db.exec('reset role')}
}
const fails=async(fn,code)=>{await assert.rejects(fn,e=>String(e.message).includes(code),code)};
await fails(()=>rpc(stranger,100,'attach_meter',{reading_id:reading,evidence_note:'reporte original firmado'}),'RECONCILE_ACTOR_DENIED');
await fails(()=>rpc(mechanic,101,'finalize_cost',{evidence_note:'control de costos'}),'RECONCILE_ACTOR_DENIED');
await fails(()=>rpc(mechanic,102,'attach_meter',{reading_id:reading,evidence_note:'reporte original firmado'},previous),'RECONCILE_CLOSE_CHANGED');
await fails(()=>rpc(mechanic,103,'attach_meter',{reading_id:otherReading,evidence_note:'reporte original firmado'}),'RECONCILE_READING_OUT_OF_CYCLE');
await fails(()=>rpc(reviewer,104,'finalize_cost',{evidence_note:'control de costos'}),'RECONCILE_TIME_PENDING');
let attached=await rpc(mechanic,105,'attach_meter',{reading_id:reading,evidence_note:'reporte original firmado'});
assert.equal(attached.result.meter_hours,1100);
assert.equal((await rpc(mechanic,105,'attach_meter',{reading_id:reading,evidence_note:'reporte original firmado'})).idempotent,true);
await fails(()=>rpc(mechanic,105,'attach_meter',{reading_id:reading,evidence_note:'otro respaldo firmado'}),'RECONCILE_REQUEST_CONFLICT');
await fails(()=>rpc(mechanic,106,'validate_meter',{attachment_event_id:attached.event_id}),'RECONCILE_ACTOR_DENIED');
// A different real meter linked in the current cycle cannot be changed.
await db.query("update work_order_runtime_evidence set evidence_status='meter_reading',runtime_reading_id=$1,unavailable_reason=null,recorded_at=$2 where work_order_id=$3",[conflictingReading,'2026-12-28T12:10:00Z',wo]);
await fails(()=>rpc(reviewer,119,'validate_meter',{attachment_event_id:attached.event_id}),'RECONCILE_EXISTING_EVIDENCE_CONFLICT');
assert.equal((await db.query('select runtime_reading_id from work_order_runtime_evidence')).rows[0].runtime_reading_id,conflictingReading);
// Merely having an old reading does not establish provenance if evidence admission is current.
await db.query("update work_order_runtime_evidence set runtime_reading_id=$1 where work_order_id=$2",[oldReading,wo]);
await fails(()=>rpc(reviewer,120,'validate_meter',{attachment_event_id:attached.event_id}),'RECONCILE_EXISTING_EVIDENCE_CONFLICT');
// A prior-cycle reading with prior admission is safe to replace, preserving its full evidence.
await db.query("update work_order_runtime_evidence set recorded_at=$1,notes='Acta del ciclo anterior' where work_order_id=$2",['2026-12-27T11:30:00Z',wo]);
let validated=await rpc(reviewer,107,'validate_meter',{attachment_event_id:attached.event_id});
assert.equal(validated.result.next_due_meter,1200);
assert.equal(validated.result.previous_runtime_evidence.runtime_reading_id,oldReading);
assert.equal(validated.result.previous_runtime_evidence.notes,'Acta del ciclo anterior');
assert.equal((await db.query('select runtime_reading_id from work_order_runtime_evidence')).rows[0].runtime_reading_id,reading);
assert.equal((await db.query('select count(*)::int n from asset_runtime_readings')).rows[0].n,4);
assert.equal((await rpc(reviewer,107,'validate_meter',{attachment_event_id:attached.event_id})).idempotent,true);
let scheduleRow=(await db.query('select * from preventive_maintenance_schedules')).rows[0];
assert.equal(scheduleRow.generated_work_order_id,null);
assert.equal(Number(scheduleRow.current_meter_snapshot),1120);
assert.equal(Number(scheduleRow.last_executed_meter),1100);
await fails(()=>rpc(reviewer,108,'validate_meter',{attachment_event_id:attached.event_id}),'RECONCILE_METER_ALREADY_VALIDATED');
const proof={timer_event_id:stale,resolution:'verified',verified_seconds:60,evidence_note:'registro de turno firmado'};
await fails(()=>rpc(reviewer,109,'resolve_time',{...proof,verified_seconds:19000}),'RECONCILE_TIME_OUT_OF_RANGE');
await fails(()=>rpc(reviewer,118,'resolve_time',{...proof,verified_seconds:0}),'RECONCILE_TIME_OUT_OF_RANGE');
let time=await rpc(reviewer,110,'resolve_time',proof);
assert.equal(time.result.consolidated_seconds,180);
assert.equal((await rpc(reviewer,110,'resolve_time',proof)).idempotent,true);
await fails(()=>rpc(reviewer,111,'resolve_time',proof),'RECONCILE_TIME_ALREADY_RESOLVED');
await fails(()=>rpc(reviewer,112,'resolve_time',{timer_event_id:unknown,resolution:'verified',verified_seconds:0,evidence_note:'registro de turno firmado'}),'RECONCILE_TIME_INTERVAL_INVALID');
let excluded=await rpc(reviewer,113,'resolve_time',{timer_event_id:unknown,resolution:'exclude',evidence_note:'sin respaldo para cuantificar'});
assert.equal(excluded.result.verified_seconds,null);
assert.equal(excluded.result.consolidated_seconds,180);
await db.exec('update work_order_final_cost_v1 set pending_parts=1');
await fails(()=>rpc(reviewer,114,'finalize_cost',{evidence_note:'control de costos'}),'RECONCILE_COST_PENDING_OR_CONFLICT');
await db.exec('update work_order_final_cost_v1 set pending_parts=0');
const cost=await rpc(reviewer,115,'finalize_cost',{evidence_note:'control de costos'});
assert.equal(cost.result.closure_sequence,2);
assert.equal(cost.result.total_cost,30);
assert.equal((await rpc(reviewer,115,'finalize_cost',{evidence_note:'control de costos'})).idempotent,true);
await fails(()=>rpc(reviewer,116,'finalize_cost',{evidence_note:'control de costos'}),'RECONCILE_CYCLE_FINALIZED_OR_CHANGED');
const order=(await db.query('select * from maintenance_work_orders')).rows[0];
assert.equal(order.status,'completed');assert.equal(order.timer_status,'idle');assert.equal(order.timer_start_time,null);
assert.equal(order.total_timer_seconds,180);assert.equal(order.closed_at.toISOString(),new Date(stamp).toISOString());
const snapshots=(await db.query('select closure_sequence,total_cost from work_order_closure_cost_snapshots order by closure_sequence')).rows;
assert.equal(snapshots.length,2);assert.equal(Number(snapshots[0].total_cost),500);assert.equal(Number(snapshots[1].total_cost),30);
assert.equal((await db.query('select closure_sequence from maintenance_cost_intelligence_base_v1')).rows[0].closure_sequence,2);
await db.query("insert into work_order_closure_cost_snapshots(organization_id,work_order_id,closure_sequence,total_cost) values($1,$2,3,900)",[org,wo]);
assert.equal((await db.query('select count(*)::int n from maintenance_cost_intelligence_base_v1')).rows[0].n,0);
const gate=await db.query("select has_function_privilege('authenticated','public.motil_reconcile_technical_close_v1(uuid,uuid,uuid,bigint,uuid,text,jsonb)','EXECUTE') app,has_function_privilege('service_role','public.motil_reconcile_technical_close_v1(uuid,uuid,uuid,bigint,uuid,text,jsonb)','EXECUTE') service");
assert.equal(gate.rows[0].app,false);assert.equal(gate.rows[0].service,true);
console.log('PASS SQL runtime: exact cycle, denied actor, cross-tenant reading, idempotency, no self approval, meter schedule once, prior-cycle pointer replaced and preserved, current/ambiguous evidence conflict denied, bounded verified time + excluded unknown, cost pending + single snapshot, closed timer unchanged, service-role-only');
await db.close();

