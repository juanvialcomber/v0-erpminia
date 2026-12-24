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
  orders:[{canonical_asset_id:'v2',work_order_id:'x'},{canonical_asset_id:'v2',work_order_id:'x'}],
  documents:[
    {asset_id:'v1',status:'active',valid_until:'2027-03-01T12:00:00Z'},
    {asset_id:'v2',status:'active',valid_until:'2026-12-23T12:00:00Z'},
    {asset_id:'v3',status:'draft',valid_until:'2027-03-01T12:00:00Z'},
    {asset_id:'v4',status:'active',valid_until:'2027-01-10T12:00:00Z'},
  ],
  runtime:[runtime('v1',1241),runtime('v2',0),runtime('v3',200,1),runtime('v5',null)],
};
const dashboard=()=>buildFleetDashboard([...assets,{id:'excluded',asset_type:'fixed',name:'Molino'}],sources,now);
test('vehicle 1: historical availability only, pending preventive and dated approved record',()=>{
 const r=dashboard().vehicles[0];
 assert.deepEqual(r.availability,{state:'observed',pct:80,days:3,asOf:'2026-12-23'});
 assert.equal(r.preventive.nextHours,50);assert.equal(r.documents.state,'registered_current');assert.equal(r.meter.hours,1241);
});
test('vehicle 2: real zero availability and meter not coerced to unknown; overdue and deduped OT',()=>{
 const r=dashboard().vehicles[1];
 assert.equal(r.availability.pct,0);assert.equal(r.meter.hours,0);assert.equal(r.preventive.overdue,1);
 assert.equal(r.openOrders,1);assert.equal(r.documents.expired,1);assert.equal(r.documents.state,'expired');
});
test('vehicle 3: invalid availability basis, conflicted meter, unapproved document and unknown preventive',()=>{
 const r=dashboard().vehicles[2];
 assert.equal(r.availability.pct,null);assert.equal(r.meter.hours,null);assert.equal(r.documents.state,'review');
 assert.equal(r.preventive.state,'review');assert.equal(r.preventive.nextHours,null);assert.equal(r.preventive.unknown,1);
});
test('vehicle 4: upcoming expiry not a claim of certified full compliance and no configured plan explicit',()=>{
 const r=dashboard().vehicles[3];
 assert.equal(r.documents.state,'upcoming');assert.equal(r.documents.upcoming,1);
 assert.equal(r.preventive.state,'not_configured');assert.equal(r.availability.state,'unknown');
});
test('vehicle 5: no documents or meter evidence; aggregate matches exactly five synthetic vehicles',()=>{
 const d=dashboard(),r=d.vehicles[4];
 assert.equal(r.documents.state,'not_registered');assert.equal(r.meter.hours,null);
 assert.deepEqual(d.summary,{total:5,availabilityObserved:2,preventiveAlerts:1,documentAlerts:2,vehiclesWithOrders:1,meterRecorded:2});
});
test('invalid dates do not normalize into valid evidence and kilometer values do not become hours',()=>{
 const d=buildFleetDashboard(assets,{...sources,availability:[{...av('v1',90),last_availability_date:'2026-11-31'}],
  documents:[{asset_id:'v1',status:'active',valid_until:'2026-11-31T12:00:00Z'}],
  runtime:[{canonical_asset_id:'v1',reading_count:1,last_reading_at:'2026-11-31T12:00:00Z',latest_meter_hours:50,reset_count:0},
    {canonical_asset_id:'v2',reading_count:1,last_reading_at:'2026-12-23T12:00:00Z',latest_meter_km:85000,reset_count:0}]},now);
 assert.equal(d.vehicles[0].availability.pct,null);assert.equal(d.vehicles[0].documents.state,'review');assert.equal(d.vehicles[0].meter.hours,null);
 assert.equal(d.vehicles[1].meter.hours,null);
});
test('source error cannot masquerade as zero; reject truncated or uncounted results',()=>{
 assert.equal(completeRows({data:[],count:1,error:null}),null);
 assert.equal(completeRows({data:[],error:null}),null);
 assert.equal(completeRows({data:[],count:0,error:{code:'failure'}}),null);
 const d=buildFleetDashboard(assets,{...sources,documents:null,availability:null,orders:null},now);
 assert.equal(d.summary.documentAlerts,null);assert.equal(d.summary.availabilityObserved,null);assert.equal(d.summary.vehiclesWithOrders,null);
 assert.equal(d.vehicles[0].documents.total,null);assert.equal(d.vehicles[0].availability.state,'unavailable');assert.equal(d.vehicles[0].openOrders,null);
});
test('batch aggregator scopes every query to the tenant and only identified vehicle ids',async()=>{
 const calls=[];
 const tables={canonical_assets_current:[...assets,{id:'excluded',name:'Molino'}],asset_operational_state_v1:sources.availability,preventive_maintenance_hour_status_v1:sources.preventive,work_order_close_readiness_v2:sources.orders,module_documents:sources.documents,asset_runtime_summary_v1:sources.runtime};
 const supabase={from(table){
   const call={table,eq:[],in:[],select:null};calls.push(call);
   return {select(cols,options){call.select=[cols,options];return this;},eq(...args){call.eq.push(args);return this;},in(...args){call.in.push(args);return this;},order(){return this;},limit(n){call.limit=n;return this;},then(resolve){const data=tables[table];return Promise.resolve(resolve({data,count:data.length,error:null}));}};
 }};
 const d=await loadFleetDashboard(supabase,'org',now);
 assert.equal(d.summary.total,5);assert.equal(calls.length,6);
 assert.ok(calls.every(c=>c.eq.some(([k,v])=>k==='organization_id'&&v==='org')));
 assert.ok(calls.every(c=>c.limit===1000&&c.select[1].count==='exact'));
 assert.ok(calls.slice(1).every(c=>c.in.length===1&&JSON.stringify(c.in[0][1])===JSON.stringify(ids)));
 assert.ok(calls.find(c=>c.table==='module_documents').eq.some(([k,v])=>k==='category'&&v==='equipos'));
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
