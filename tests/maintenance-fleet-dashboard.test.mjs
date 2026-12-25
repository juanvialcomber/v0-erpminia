import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildFleetDashboard, completeRows, loadFleetDashboard, projectFleetWhatsapp } from '../lib/maintenance/fleet-dashboard.mjs';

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
 assert.match(route,/loadFleetDashboard\(context.supabase, context.organizationId, Date.now\(\), policy, !scope.isWorkshopHead, workshopAccess\)/);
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

const waAssets=[{...assets[0],license_plate:'ZZQA-01'},{...assets[1],license_plate:'ZZQB-02'},{...assets[2],license_plate:'ZZQC-03'},{...assets[3],license_plate:'ZZQD-04'}];
const waMessages=[{id:101,occurred_at:'2026-12-24T09:13:00Z',body:'Vehículo ZZQA-01: operativa, observación de prueba sintética\nVehículo ZZQD-04: Operativa, observación sintética.'},{id:102,occurred_at:'2026-12-24T08:35:43Z',body:'Vehículo ZZQB-02 (112000km) operativa\nVehículo ZZQC-03 (81000 km)'},{id:103,occurred_at:'2026-12-23T08:35:43Z',body:'Vehículo ZZQB-02 (112000km) operativa\nVehículo ZZQC-03 (81000 km)'}];
test('exact plate observations report synthetic fleet discrepancies without adopting status or readings',()=>{
 const w=projectFleetWhatsapp(waAssets,waMessages,now);
 assert.equal(w.length,4);assert.equal(w.find(r=>r.asset_id==='v2').repeated,true);assert.equal(w.find(r=>r.asset_id==='v2').firstReportedAt,'2026-12-23T08:35:43Z');
 assert.equal(w.find(r=>r.asset_id==='v3').status,null);assert.equal(w.find(r=>r.asset_id==='v3').value,81000);
 const d=buildFleetDashboard(waAssets,{...sources,reportedEmail:[{...reported,reported_equipment_status:'FUERA DE SERVICIO'},{...reported,candidate_asset_id:'v2',report_date:'2026-12-22',meter_value:114000},{...reported,candidate_asset_id:'v3',report_date:'2026-12-22',meter_value:83000}],whatsapp:w},now);
 assert.deepEqual(d.vehicles[0].whatsapp.differences,['Estado distinto al correo']);assert.deepEqual(d.vehicles[1].whatsapp.differences,['Lectura distinta al correo']);assert.deepEqual(d.vehicles[2].whatsapp.differences,['Lectura distinta al correo']);
 assert.equal(d.vehicles[0].recordedStatus,null);assert.equal(d.vehicles[0].meter.value,1241);assert.equal(d.vehicles[1].meter.value,0);assert.ok(!JSON.stringify(d).includes('observación de prueba sintética'));
});
test('ambiguous plates, out-of-window, copied lines, mixed meters and status must not be projected',()=>{
 const w=projectFleetWhatsapp([...waAssets,{...assets[4],license_plate:'ZZQA01'}],[...waMessages,{id:12,occurred_at:'2026-12-24T10:00:00Z',body:'ZZQB-02 ZZQC-03 fuera de servicio'},{id:13,occurred_at:'2026-12-24T10:00:00Z',body:'> ZZQB-02 99999 km'},{id:14,occurred_at:'2026-12-24T10:00:00Z',body:'ZZQB-02 1234 km 2345 km operativa fuera de servicio'},{id:15,occurred_at:'2026-12-01T10:00:00Z',body:'ZZQB-02 fuera de servicio'}],now);
 assert.ok(!w.some(r=>r.asset_id==='v1'||r.asset_id==='v5'));assert.equal(w.find(r=>r.asset_id==='v2').value,112000);
});

test('WhatsApp query scoped to verified group and tenant, revalidated before projection',async()=>{
 const calls=[];const groups=[{id:'g1',enabled:true,display_name:'Grupo 2',chat_id:'approved'},{id:'g2',enabled:true,display_name:'Grupo 2',chat_id:'excluded'}];
 const tables={canonical_assets_current:waAssets,asset_operational_state_v1:[],preventive_maintenance_hour_status_v1:[],preventive_maintenance_schedules:[],maintenance_work_orders:[],module_documents:[],asset_runtime_summary_v1:[],planning_asset_meter_readings:[],motil_email_equipment_meter_stage:[],motil_whatsapp_groups:groups,motil_whatsapp_messages:waMessages.map(m=>({...m,group_id:'g1'}))};
 const supabase={from(table){const c={table,eq:[],in:[],gte:[],lte:[]};calls.push(c);return {select(){return this;},eq(...v){c.eq.push(v);return this;},in(...v){c.in.push(v);return this;},gte(...v){c.gte.push(v);return this;},lte(...v){c.lte.push(v);return this;},order(){return this;},not(){return this;},limit(){return this;},then(resolve){const data=tables[table].filter(r=>table!=='motil_whatsapp_groups'||!c.in.length||c.in[0][1].includes(r.id));return Promise.resolve(resolve({data,count:data.length,error:null}));}};}};
 const d=await loadFleetDashboard(supabase,'org',now,g=>g.enabled&&g.chat_id==='approved');
 const m=calls.find(c=>c.table==='motil_whatsapp_messages');assert.deepEqual(m.in,[['group_id',['g1']]]);assert.equal(m.gte.length,1);assert.equal(m.lte.length,1);assert.equal(calls.filter(c=>c.table==='motil_whatsapp_groups').length,2);assert.ok(calls.every(c=>c.eq.some(([k,v])=>k==='organization_id'&&v==='org')));assert.equal(d.vehicles[0].whatsapp.state,'reported');
});

test('conflicting email readings are visible as a reported discrepancy, without a guessed value',()=>{
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[reported,{...reported,meter_value:93000}]},now);
 assert.equal(d.vehicles[0].reportedEmail.state,'conflict');assert.equal(d.vehicles[0].reportedEmail.value,null);assert.equal(d.vehicles[0].reportedEmail.remaining,null);
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(page,/function reportedReview\(vehicle:Vehicle\)\{return vehicle\.reportedEmail\.state==='conflict'/);
 assert.match(page,/function attention\(vehicle: Vehicle\) \{\s*return reportedReview\(vehicle\)/);
 assert.match(page,/filter==='reported'\?\(reportedPlan\(vehicle\)\|\|reportedReview\(vehicle\)\)/);
 assert.match(page,/Number\(reportedReview\(b\)\)-Number\(reportedReview\(a\)\)/);
});

const estimateHistory=[
 {...reported,report_date:'2026-12-14',meter_value:90000,review_reason:'IDENTITY_CANDIDATE: patente exacta única en nombre de activo; revisión pendiente'},
 {...reported,report_date:'2026-12-19',meter_value:95000,review_reason:'IDENTITY_CANDIDATE: patente exacta única en nombre de activo; revisión pendiente'},
 {...reported,report_date:'2026-12-24',meter_value:98000,review_reason:'IDENTITY_CANDIDATE: patente exacta única en nombre de activo; revisión pendiente'},
];
const estimateOf=(rows,overrides={})=>buildFleetDashboard(assets,{...sources,reportedEmail:rows,...overrides},now).vehicles[0].maintenanceEstimate;
test('estimate uses distinct report dates, stable observed rates and valid target; official unchanged',()=>{
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[...estimateHistory,{...estimateHistory[1],source_row:8}]},now);
 assert.deepEqual(d.vehicles[0].maintenanceEstimate,{state:'estimate_upcoming',reason:null,date:'2026-12-27',daysUntil:3,ratePerDay:800,sampleDays:3,spanDays:10});
 assert.equal(d.vehicles[0].meter.value,1241);assert.deepEqual(d.summary,dashboard().summary);
 const midnightChile=buildFleetDashboard(assets,{...sources,reportedEmail:estimateHistory},Date.parse('2026-12-25T01:30:00Z')).vehicles[0].maintenanceEstimate;
 assert.equal(midnightChile.daysUntil,3);assert.equal(midnightChile.date,'2026-12-27');
});
test('insufficient days, insufficient span and stale report date do not generate estimates',()=>{
 assert.equal(estimateOf(estimateHistory.slice(1)).reason,'insufficient_history');
 assert.equal(estimateOf(estimateHistory.map((r,i)=>({...r,report_date:'2026-12-'+(22+i)}))).reason,'insufficient_history');
 assert.equal(estimateOf(estimateHistory.map((r,i)=>({...r,report_date:['2026-12-10','2026-12-15','2026-12-20'][i]}))).reason,'stale_reading');
});
test('disputed dates or unverified identities, mixed units, and blocked readings stay unresolved',()=>{
 const cases=[
  [[...estimateHistory,{...estimateHistory[1],meter_value:96000}],'same_day_conflict'],
  [estimateHistory.map((r,i)=>i===1?{...r,meter_unit:'h'}:r),'meter_unit_or_value_conflict'],
  [estimateHistory.map((r,i)=>i===1?{...r,review_reason:r.review_reason+' | METER_BLOCKED'}:r),'meter_blocked'],
  [estimateHistory.map((r,i)=>i===1?{...r,review_reason:'uncertain identity'}:r),'identity_unverified'],
  [estimateHistory.map((r,i)=>i===1?{...r,review_reason:r.review_reason+' | DATE_REVIEW'}:r),'date_unverified'],
 ];
 for(const [rows,reason] of cases){const e=estimateOf(rows);assert.equal(e.reason,reason);assert.equal(e.date,null);}
});
test('regression, zero/inconsistent rate, plan discrepancy and unreachable horizon have no projected date',()=>{
 const cases=[
  [estimateHistory.map((r,i)=>i===1?{...r,meter_value:89000}:r),'regressive_meter'],
  [estimateHistory.map((r,i)=>i===1?{...r,meter_value:90000}:r),'zero_or_unstable_rate'],
  [estimateHistory.map((r,i)=>i===1?{...r,meter_value:90100}:r),'zero_or_unstable_rate'],
  [estimateHistory.map((r,i)=>i===2?{...r,next_maintenance_meter:100001}:r),'plan_unverified'],
  [estimateHistory.map(r=>({...r,maintenance_interval:1000000,next_maintenance_meter:1090000})),'outside_horizon'],
 ];
 for(const [rows,reason] of cases){const e=estimateOf(rows);assert.equal(e.reason,reason);assert.equal(e.date,null);}
});
test('reported overdue has no future estimate, and positive saldo alone does not signify upcoming',()=>{
 const overdue=estimateOf(estimateHistory.map((r,i)=>i===2?{...r,meter_value:100001}:r));
 assert.equal(overdue.state,'reported_overdue');assert.equal(overdue.date,null);
 const far=estimateOf(estimateHistory.map(r=>({...r,maintenance_interval:30000,next_maintenance_meter:120000})));
 assert.equal(far.state,'estimated');assert.equal(far.daysUntil,28);
 const source=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(source,/Próximas estimadas \(≤7 días o fecha alcanzada\)/);assert.doesNotMatch(source,/Próximos reportados con saldo positivo/);
});
test('cross-source contradiction with official same-day or recent WhatsApp prevents forecast',()=>{
 const official=[{canonical_asset_id:'v1',recorded_at:'2026-12-24T10:00:00Z',meter_value:97000,meter_unit:'km'}];
 const fromOfficial=estimateOf(estimateHistory,{planningMeter:official});
 assert.equal(fromOfficial.reason,'cross_source_conflict');assert.equal(fromOfficial.date,null);
 const whatsapp=[{asset_id:'v1',state:'reported',status:null,value:97000,unit:'km',lastReportedAt:'2026-12-24T10:00:00Z',messageId:'1'}];
 const fromWA=estimateOf(estimateHistory,{whatsapp});
 assert.equal(fromWA.reason,'cross_source_conflict');assert.equal(fromWA.date,null);
});

test('reported generator appears separately from vehicle master and never affects official vehicle totals',()=>{
 const generator={id:'gen1',asset_code:'GEN-TEST',name:'Generador QAS sintético',asset_type:'fixed',category:'equipo'};
 const d=buildFleetDashboard([...assets,generator],{...sources,reportedEmail:estimateHistory.map(r=>({...r,candidate_asset_id:'gen1',meter_unit:'h'}))},now);
 assert.equal(d.vehicles.length,5);assert.deepEqual(d.summary,dashboard().summary);assert.equal(d.reportedEquipment.length,1);assert.equal(d.reportedEquipment[0].id,'gen1');assert.equal(d.reportedEquipment[0].maintenanceEstimate.state,'estimate_upcoming');assert.equal(d.reportedEquipment[0].reportedEmail.unit,'h');
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(page,/data\.reportedEquipment\.length/);assert.match(page,/No incluidos en los indicadores oficiales de flota/);
});

test('only authorized organization-wide scope adds equipment staging and explicit meter reads',async()=>{
 const generator={id:'gen1',name:'Generador sintético',asset_type:'fixed'};
 const calls=[];
 const rows={canonical_assets_current:[...assets,generator],asset_operational_state_v1:[],preventive_maintenance_hour_status_v1:[],preventive_maintenance_schedules:[],maintenance_work_orders:[],module_documents:[],asset_runtime_summary_v1:[],planning_asset_meter_readings:[],motil_email_equipment_meter_stage:estimateHistory.map(r=>({...r,candidate_asset_id:'gen1',meter_unit:'h'}))};
 const db={from(table){const c={table,eq:[],in:[]};calls.push(c);return {select(){return this;},eq(...v){c.eq.push(v);return this;},in(...v){c.in.push(v);return this;},not(){return this;},order(){return this;},limit(){return this;},then(resolve){const data=rows[table].filter(r=>!c.in.length||c.in[0][1].includes(r[c.in[0][0]]));return Promise.resolve(resolve({data,count:data.length,error:null}));}};}};
 const scoped=await loadFleetDashboard(db,'org',now,null,false);
 assert.equal(scoped.reportedEquipment.length,0);assert.ok(calls.filter(c=>c.in.length).every(c=>!c.in[0][1].includes('gen1')));
 calls.length=0;
 const wide=await loadFleetDashboard(db,'org',now,null,true);
 assert.equal(wide.reportedEquipment.length,1);assert.equal(wide.summary.total,5);
 assert.deepEqual(calls.filter(c=>c.in.some(([,ids])=>ids.includes('gen1'))).map(c=>c.table).sort(),['motil_email_equipment_meter_stage','planning_asset_meter_readings']);
 assert.ok(calls.every(c=>c.eq.some(([key,value])=>key==='organization_id'&&value==='org')));
});

const unlinkedExample={...reported,id:'stage-a',candidate_asset_id:null,asset_name_raw:'Vehículo sintético XA',mine_name:'Faena Norte',review_reason:'IDENTITY_BLOCKED: patente declarada y CC discrepantes o ambiguos',report_date:'2026-12-24'};
test('unlinked identity review groups exact reported labels and mines without creating assets',()=>{
 const rows=[unlinkedExample,{...unlinkedExample,id:'stage-b',source_row:8,report_date:'2026-12-23',asset_name_raw:'Vehículo  sintético XA'},{...unlinkedExample,id:'stage-c',source_row:9,mine_name:'Faena Sur'},{...unlinkedExample,id:'stage-d',source_row:10,asset_name_raw:'Bomba sintética x 4',review_reason:'IDENTITY_BLOCKED: sin identidad inequívoca en maestro vigente'}];
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[],unlinkedEmail:rows},now);
 assert.equal(d.reviewQueue.state,'complete');assert.equal(d.reviewQueue.unlinkedRowCount,4);assert.equal(d.reviewQueue.items.length,3);assert.equal(d.vehicles.length,5);assert.equal(d.reportedEquipment.length,0);
 const conflict=d.reviewQueue.items.find(x=>x.mine==='Faena Norte'&&x.reason==='plate_cc_conflict');
 assert.equal(conflict.rowCount,2);assert.equal(conflict.linked,false);assert.equal(conflict.sources.length,2);assert.equal(conflict.sources[0].row,7);assert.match(conflict.required,/patente y centro de costo/);
 assert.ok(d.reviewQueue.items.some(x=>x.reason==='grouped_equipment'));assert.ok(!JSON.stringify(d.reviewQueue).includes('IDENTITY_BLOCKED'));
});
test('linked annual plan and same-day source conflict carry next evidence requirements',()=>{
 const annual={...reported,candidate_asset_id:'v2',meter_unit:'Anual',meter_value:null,maintenance_interval:null,last_maintenance_meter:null,next_maintenance_meter:null,mine_name:'Faena Norte',review_reason:'PLAN_REVIEW'};
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[{...reported,mine_name:'Faena Sur'},{...reported,source_row:9,meter_value:93000,mine_name:'Faena Sur'},annual],unlinkedEmail:[]},now);
 const conflict=d.reviewQueue.items.find(x=>x.reason==='same_day_conflict');
 assert.equal(conflict.kind,'source');assert.equal(conflict.linked,true);assert.equal(conflict.sources.length,2);
 const plan=d.reviewQueue.items.find(x=>x.reason==='annual_without_date');assert.equal(plan.kind,'plan');assert.match(plan.required,/fecha de última mantención anual/);
 assert.deepEqual(d.summary,dashboard().summary);
});
test('unavailable queue source is partial, and site-scoped calls reveal no exception data',()=>{
 const partial=buildFleetDashboard(assets,{...sources,reportedEmail:[reported],unlinkedEmail:null},now);
 assert.equal(partial.reviewQueue.state,'partial');assert.equal(partial.reviewQueue.unlinkedRowCount,null);
 const limited=buildFleetDashboard(assets,{...sources,reportedEmail:[reported]},now);
 assert.equal(limited.reviewQueue.state,'scope_limited');assert.deepEqual(limited.reviewQueue.items,[]);
});
test('unlinked review read is tenant-scoped, candidate null, pending evidence and date bounded',async()=>{
 const calls=[];const tables={canonical_assets_current:assets,asset_operational_state_v1:[],preventive_maintenance_hour_status_v1:[],preventive_maintenance_schedules:[],maintenance_work_orders:[],module_documents:[],asset_runtime_summary_v1:[],planning_asset_meter_readings:[],motil_email_equipment_meter_stage:[unlinkedExample]};
 const db={from(table){const c={table,eq:[],in:[],is:[],gte:[],lte:[]};calls.push(c);return {select(cols,options){c.count=options.count;return this;},eq(...v){c.eq.push(v);return this;},in(...v){c.in.push(v);return this;},is(...v){c.is.push(v);return this;},gte(...v){c.gte.push(v);return this;},lte(...v){c.lte.push(v);return this;},not(){return this;},order(){return this;},limit(n){c.limit=n;return this;},then(resolve){const data=tables[table].filter(r=>!c.in.length||c.in[0][1].includes(r[c.in[0][0]]));return Promise.resolve(resolve({data,count:data.length,error:null}));}};}};
 const limited=await loadFleetDashboard(db,'org',now,null,false);assert.equal(limited.reviewQueue.state,'scope_limited');assert.ok(!calls.some(c=>c.is.length));
 calls.length=0;const wide=await loadFleetDashboard(db,'org',now,null,true);assert.equal(wide.reviewQueue.unlinkedRowCount,1);
 const read=calls.find(c=>c.is.length);assert.deepEqual(read.is,[['candidate_asset_id',null]]);assert.deepEqual(read.gte,[['report_date','2026-11-24']]);assert.deepEqual(read.lte,[['report_date','2026-12-24']]);assert.equal(read.count,'exact');assert.equal(read.limit,1000);assert.ok(read.eq.some(([k,v])=>k==='organization_id'&&v==='org'));assert.ok(read.eq.some(([k,v])=>k==='official_meter_written'&&v===false));
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');assert.match(page,/Bandeja de revisión de respaldos/);assert.match(page,/Falta: \{item.required\}/);assert.match(page,/queue.state==='scope_limited'/);
});

test('same-day conflicting readings retain common overdue conclusion only if every valid row shares unit and target',()=>{
 const a={...reported,meter_value:100008};
 const b={...a,source_row:8,meter_value:100017};
 const d=buildFleetDashboard(assets,{...sources,reportedEmail:[a,b],unlinkedEmail:[]},now);
 const v=d.vehicles[0];assert.equal(v.reportedEmail.state,'conflict');assert.equal(v.reportedEmail.value,null);assert.equal(v.reportedEmail.remaining,null);assert.equal(v.reportedEmail.allReportsOverdue,true);assert.equal(v.maintenanceEstimate.date,null);
 assert.equal(d.reviewQueue.items.find(i=>i.reason==='same_day_conflict').allReportsOverdue,true);
 const invalid=buildFleetDashboard(assets,{...sources,reportedEmail:[a,b,{...a,source_file_sha256:'invalid',source_row:10}]},now).vehicles[0];assert.equal(invalid.reportedEmail.allReportsOverdue,false);
 assert.deepEqual(d.summary,dashboard().summary);
 for(const row of [{...b,meter_value:99000},{...b,meter_unit:'h'},{...b,maintenance_interval:11000,next_maintenance_meter:101000},{...b,review_reason:'METER_BLOCKED'},{...b,review_reason:'DATE_REVIEW'}]){
  const mixed=buildFleetDashboard(assets,{...sources,reportedEmail:[a,row],unlinkedEmail:[]},now).vehicles[0];
  assert.equal(mixed.reportedEmail.allReportsOverdue,false);
 }
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(page,/Todos los reportes válidos indican vencimiento · no oficial/);assert.match(page,/function reportedDue\(vehicle:Vehicle\)\{return vehicle.reportedEmail.allReportsOverdue===true/);
});
