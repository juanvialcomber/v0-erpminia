import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildFleetDashboard, completeRows, loadFleetDashboard } from '../lib/maintenance/fleet-dashboard.mjs';

const now=Date.parse('2026-12-24T12:00:00Z');
const ids=['v1','v2','v3','v4','v5'];
const assets=ids.map((id,i)=>({id,asset_code:'TEST-'+i,name:'Camioneta sintética',asset_type:'vehicle'}));
const av=(id,pct)=>({canonical_asset_id:id,availability_evidence_status:'observed_30d',availability_pct:pct,last_availability_date:'2026-12-23',availability_days_30d:3,scheduled_minutes_30d:1440});
const runtime=(id,hours,reset_count=0)=>({canonical_asset_id:id,reading_count:1,last_reading_at:'2026-12-23T10:00:00Z',latest_meter_hours:hours,reset_count});
const sources={
  availability:[av('v1',80),av('v2',0),{...av('v3',100),scheduled_minutes_30d:0}],
  preventive:[
    {canonical_asset_id:'v1',hour_status:'pending',remaining_hours:50},
    {canonical_asset_id:'v2',hour_status:'overdue',remaining_hours:-20},
    {canonical_asset_id:'v3',hour_status:'needs_review',remaining_hours:0},
  ],
  calendar:[{canonical_asset_id:'v1',frequency_days:90,next_scheduled_date:'2026-12-25'},
    {canonical_asset_id:'v4',frequency_days:30,next_scheduled_date:'2026-12-23'},
    {canonical_asset_id:'v3',frequency_days:30,next_scheduled_date:'2026-11-31'}],
  orders:[{canonical_asset_id:'v2',id:'x',status:'planned'},{canonical_asset_id:'v2',id:'x',status:'planned'},
    {canonical_asset_id:'v2',id:'cancelled',status:'cancelled'},{canonical_asset_id:'v4',id:'closed',status:'closed'}],
  documents:[
    {asset_id:'v1',status:'active',valid_until:'2027-03-01T12:00:00Z'},
    {asset_id:'v2',status:'active',valid_until:'2026-12-23T12:00:00Z'},
    {asset_id:'v3',status:'draft',valid_until:'2027-03-01T12:00:00Z'},
    {asset_id:'v4',status:'active',valid_until:'2027-01-10T12:00:00Z'},
  ],
  runtime:[runtime('v1',1241),runtime('v2',0),runtime('v3',200,1),runtime('v5',null)],
  planningMeter:[
    {canonical_asset_id:'v1',recorded_at:'2026-12-23T10:00:00Z',meter_value:1241,meter_unit:'h'},
    {canonical_asset_id:'v2',recorded_at:'2026-12-23T10:00:00Z',meter_value:0,meter_unit:'km'},
  ],
};
const dashboard=()=>buildFleetDashboard([...assets,{id:'excluded',asset_type:'fixed',name:'Molino'}],sources,now);
test('vehicle 1: historical availability only, pending preventive and dated approved record',()=>{
 const r=dashboard().vehicles[0];
 assert.deepEqual(r.availability,{state:'observed',pct:80,days:3,asOf:'2026-12-23'});
 assert.equal(r.preventive.nextHours,50);assert.equal(r.documents.state,'registered_current');assert.equal(r.meter.value,1241);assert.equal(r.meter.unit,'h');assert.equal(r.calendar.nextDate,'2026-12-25');
});
test('vehicle 2: real zero availability and meter not coerced to unknown; overdue and deduped OT',()=>{
 const r=dashboard().vehicles[1];
 assert.equal(r.availability.pct,0);assert.equal(r.meter.value,0);assert.equal(r.meter.unit,'km');assert.equal(r.preventive.overdue,1);
 assert.equal(r.openOrders,1);assert.equal(r.documents.expired,1);assert.equal(r.documents.state,'expired');
});
test('vehicle 3: invalid availability basis, conflicted meter, unapproved document and unknown preventive',()=>{
 const r=dashboard().vehicles[2];
 assert.equal(r.availability.pct,null);assert.equal(r.meter.value,null);assert.equal(r.documents.state,'review');
 assert.equal(r.preventive.state,'review');assert.equal(r.preventive.nextHours,null);assert.equal(r.preventive.unknown,1);assert.equal(r.calendar.state,'review');
});
test('vehicle 4: upcoming expiry not a claim of certified full compliance and no configured plan explicit',()=>{
 const r=dashboard().vehicles[3];
 assert.equal(r.documents.state,'upcoming');assert.equal(r.documents.upcoming,1);
 assert.equal(r.preventive.state,'not_configured');assert.equal(r.availability.state,'unknown');assert.equal(r.calendar.overdue,1);assert.equal(r.openOrders,0);
});
test('vehicle 5: no documents or meter evidence; aggregate matches exactly five synthetic vehicles',()=>{
 const d=dashboard(),r=d.vehicles[4];
 assert.equal(r.documents.state,'not_registered');assert.equal(r.meter.value,null);
 assert.deepEqual(d.summary,{total:5,availabilityObserved:2,preventiveAlerts:2,documentAlerts:2,vehiclesWithOrders:1,meterRecorded:2});
});
test('invalid dates do not normalize into valid evidence and kilometer values do not become hours',()=>{
 const d=buildFleetDashboard(assets,{...sources,availability:[{...av('v1',90),last_availability_date:'2026-11-31'}],
  documents:[{asset_id:'v1',status:'active',valid_until:'2026-11-31T12:00:00Z'}],
  runtime:[{canonical_asset_id:'v1',reading_count:1,last_reading_at:'2026-11-31T12:00:00Z',latest_meter_hours:50,reset_count:0},
    {canonical_asset_id:'v2',reading_count:1,last_reading_at:'2026-12-23T12:00:00Z',latest_meter_hours:85000,reset_count:0}],planningMeter:[{canonical_asset_id:'v1',recorded_at:'2026-11-31T12:00:00Z',meter_value:50,meter_unit:'h'}]},now);
 assert.equal(d.vehicles[0].availability.pct,null);assert.equal(d.vehicles[0].documents.state,'review');assert.equal(d.vehicles[0].meter.value,null);
 assert.equal(d.vehicles[1].meter.value,null);assert.equal(d.vehicles[1].meter.state,'unit_unknown');
});
test('source error cannot masquerade as zero; reject truncated or uncounted results',()=>{
 assert.equal(completeRows({data:[],count:1,error:null}),null);
 assert.equal(completeRows({data:[],error:null}),null);
 assert.equal(completeRows({data:[],count:0,error:{code:'failure'}}),null);
 const d=buildFleetDashboard(assets,{...sources,documents:null,availability:null,orders:null,calendar:null,planningMeter:null},now);
 assert.equal(d.summary.documentAlerts,null);assert.equal(d.summary.preventiveAlerts,null);assert.equal(d.summary.meterRecorded,null);assert.equal(d.summary.availabilityObserved,null);assert.equal(d.summary.vehiclesWithOrders,null);
 assert.equal(d.vehicles[0].documents.total,null);assert.equal(d.vehicles[0].availability.state,'unavailable');assert.equal(d.vehicles[0].openOrders,null);
});
test('batch aggregator scopes every query to the tenant and only identified vehicle ids',async()=>{
 const calls=[];
 const tables={canonical_assets_current:[...assets,{id:'excluded',name:'Molino'}],asset_operational_state_v1:sources.availability,preventive_maintenance_hour_status_v1:sources.preventive,preventive_maintenance_schedules:sources.calendar,maintenance_work_orders:sources.orders,module_documents:sources.documents,asset_runtime_summary_v1:sources.runtime,planning_asset_meter_readings:sources.planningMeter,motil_email_equipment_meter_stage:[]};
 const supabase={from(table){
   const call={table,eq:[],in:[],select:null};calls.push(call);
   return {select(cols,options){call.select=[cols,options];return this;},eq(...args){call.eq.push(args);return this;},in(...args){call.in.push(args);return this;},not(...args){call.not=args;return this;},order(){return this;},limit(n){call.limit=n;return this;},then(resolve){const data=tables[table];return Promise.resolve(resolve({data,count:data.length,error:null}));}};
 }};
 const d=await loadFleetDashboard(supabase,'org',now);
 assert.equal(d.summary.total,5);assert.equal(calls.length,9);assert.deepEqual(calls.find(c=>c.table==='maintenance_work_orders').not,['status','in','(completed,closed,cancelled,canceled)']);
 assert.ok(calls.every(c=>c.eq.some(([k,v])=>k==='organization_id'&&v==='org')));
 assert.ok(calls.every(c=>c.limit===1000&&c.select[1].count==='exact'));
 assert.ok(calls.slice(1).every(c=>c.in.length===1&&JSON.stringify(c.in[0][1])===JSON.stringify(ids)));
 assert.deepEqual(calls.find(c=>c.table==='motil_email_equipment_meter_stage').in,[['candidate_asset_id',ids]]);
 assert.ok(calls.find(c=>c.table==='module_documents').eq.some(([k,v])=>k==='category'&&v==='equipos'));
});
test('conflicting units, same-time values or material meter decreases stay unknown',()=>{
 const meters=[{canonical_asset_id:'v1',recorded_at:'2026-12-23T10:00:00Z',meter_value:100,meter_unit:'km'},
   {canonical_asset_id:'v1',recorded_at:'2026-12-23T10:00:00Z',meter_value:10,meter_unit:'h'},
   {canonical_asset_id:'v2',recorded_at:'2026-12-23T10:00:00Z',meter_value:10,meter_unit:'km'},
   {canonical_asset_id:'v2',recorded_at:'2026-12-22T10:00:00Z',meter_value:100,meter_unit:'km'}];
 const d=buildFleetDashboard(assets,{...sources,planningMeter:meters},now);
 assert.equal(d.vehicles[0].meter.value,null);assert.equal(d.vehicles[1].meter.value,null);
});
test('route keeps read gate and organization binding; page uses one bounded endpoint and responsive cards',()=>{
 const route=readFileSync(new URL('../app/api/maintenance/fleet-dashboard/route.ts',import.meta.url),'utf8');
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(route,/requireModuleAccess\(request, MODULE_KEYS.MANT_OPERACIONES\)/);
 assert.match(route,/access.organizationId !== context.organizationId/);
 assert.match(route,/access.user\?\.id !== context.userId/);
 assert.match(route,/loadFleetDashboard\(context.supabase, context.organizationId, Date.now\(\)\)/);
 assert.doesNotMatch(route,/export async function (POST|PATCH|DELETE)/);
 assert.match(page,/useSWR<Fleet>\('\/api\/maintenance\/fleet-dashboard'/);
 assert.match(page,/grid-cols-2 gap-3 xl:grid-cols-5/);
 assert.match(page,/sm:grid-cols-2 xl:grid-cols-5/);
 assert.match(page,/N\/D no equivale a cero/);
});

const reported={candidate_asset_id:'v1',source_manifest_id:'manifest-1',source_file_sha256:'a'.repeat(64),source_sheet:'Equipos',source_row:7,report_date:'2026-12-24',meter_unit:'km',meter_value:92000,maintenance_interval:10000,last_maintenance_meter:90000,next_maintenance_meter:100000,reported_equipment_status:'Operativo',reported_work:'Cambio de aceite',review_status:'needs_review',evidence_status:'email_workbook_no_meter_photo',official_meter_written:false};
test('pending email evidence never overwrites official readings, preventive alerts or OT',()=>{
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[reported,{...reported,candidate_asset_id:'outside'}]},now);
 assert.equal(d.vehicles[0].reportedEmail.state,'pending_validation'); assert.equal(d.vehicles[0].reportedEmail.value,92000); assert.equal(d.vehicles[0].reportedEmail.unit,'km'); assert.equal(d.vehicles[0].reportedEmail.nextMaintenance,100000);
 assert.equal(d.vehicles[0].meter.value,1241); assert.equal(d.vehicles[0].meter.unit,'h'); assert.equal(d.vehicles[0].preventive.nextHours,50); assert.equal(d.vehicles[0].openOrders,0); assert.deepEqual(d.summary,dashboard().summary);
 assert.equal(d.vehicles[1].reportedEmail.state,'not_reported');
});
test('ambiguous or invalid email evidence cannot masquerade as a verified report',()=>{
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[reported,{...reported,meter_value:93000},{...reported,candidate_asset_id:'v2',report_date:'2026-11-31'},{...reported,candidate_asset_id:'v3',official_meter_written:true},{...reported,candidate_asset_id:'v4',source_file_sha256:'missing'},{...reported,candidate_asset_id:'v5',meter_unit:'Anual'}]},now);
 assert.equal(d.vehicles[0].reportedEmail.state,'conflict');assert.equal(d.vehicles[0].reportedEmail.value,null);
 assert.equal(d.vehicles[1].reportedEmail.state,'review');assert.equal(d.vehicles[2].reportedEmail.state,'not_reported');assert.equal(d.vehicles[3].reportedEmail.state,'not_reported');
 assert.equal(d.vehicles[4].reportedEmail.value,null);assert.equal(d.vehicles[4].reportedEmail.unit,null);
 assert.equal(buildFleetDashboard(assets,{...sources,reportedEmail:null},now).vehicles[0].reportedEmail.state,'unavailable');
});

test('blocked meter and plan review cannot produce usable maintenance values',()=>{
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[{...reported,review_reason:'METER_BLOCKED'},{...reported,candidate_asset_id:'v2',review_reason:'PLAN_REVIEW'}]},now);
 assert.equal(d.vehicles[0].reportedEmail.value,null); assert.equal(d.vehicles[0].reportedEmail.nextMaintenance,null);assert.equal(d.vehicles[1].reportedEmail.value,92000);assert.equal(d.vehicles[1].reportedEmail.nextMaintenance,null);
});

test('cached target variance recomputes only from verified numeric report inputs',()=>{
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[{...reported,review_reason:'CACHE_DISCREPANCY',next_maintenance_meter:100000},{...reported,candidate_asset_id:'v2',review_reason:'CACHE_DISCREPANCY | PLAN_REVIEW'}]},now);
 assert.equal(d.vehicles[0].reportedEmail.nextMaintenance,100000);assert.equal(d.vehicles[0].reportedEmail.cacheVariance,true);assert.equal(d.vehicles[0].reportedEmail.remaining,8000);assert.equal(d.vehicles[1].reportedEmail.nextMaintenance,null);
});

test('cache variance with inconsistent target withholds target and residual',()=>{
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[{...reported,review_reason:'CACHE_DISCREPANCY',next_maintenance_meter:99999}]},now);
 assert.equal(d.vehicles[0].reportedEmail.nextMaintenance,null);assert.equal(d.vehicles[0].reportedEmail.remaining,null);
});
