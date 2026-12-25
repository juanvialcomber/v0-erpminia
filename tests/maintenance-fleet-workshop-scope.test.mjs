import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadFleetDashboard } from '../lib/maintenance/fleet-dashboard.mjs';

const now=Date.parse('2026-12-25T12:00:00Z');
const locationMatches=location=>/^(mina\s+)?don jaime$/i.test(String(location||'').trim());
const orderMatches=row=>row.workshop_site==='Don Jaime'||(row.workshop_site===null&&row.assigned_person_id==='person');
const access={locationMatches,orderMatches,orderFilter:'workshop_site.eq."Don Jaime",and(workshop_site.is.null,assigned_person_id.eq.person)'};
const reported={candidate_asset_id:'same',asset_name_raw:'Camioneta sintética',mine_name:'San Pedro',source_manifest_id:'manifest',source_file_sha256:'a'.repeat(64),source_sheet:'Sheet',source_row:1,report_date:'2026-12-24',meter_unit:'km',meter_value:20000,next_maintenance_meter:30000,review_status:'needs_review',evidence_status:'email_workbook_no_meter_photo',official_meter_written:false};
function fakeDb(honorOrderFilter=false){
 const calls=[];
 const rows={
   canonical_assets_current:[{id:'same',name:'Camioneta A',asset_type:'vehicle',location:'Mina Don Jaime'},{id:'other',name:'Camioneta B',asset_type:'vehicle',location:'San Pedro'},{id:'unknown',name:'Camioneta C',asset_type:'vehicle',location:null}],
   maintenance_work_orders:[{canonical_asset_id:'same',id:'mine',status:'planned',workshop_site:'Don Jaime'},{canonical_asset_id:'same',id:'personal',status:'planned',workshop_site:null,assigned_person_id:'person'},{canonical_asset_id:'same',id:'outside',status:'planned',workshop_site:'San Pedro',assigned_person_id:'person'}],
   motil_email_equipment_meter_stage:[reported],
 };
 return {calls,db:{from(table){
   const c={table,ids:[],filters:[],or:null};calls.push(c);
   return {select(){return this;},eq(...v){c.filters.push(v);return this;},in(key,ids){c.ids=ids;c.key=key;return this;},not(){return this;},order(){return this;},limit(){return this;},or(f){c.or=f;return this;},then(resolve){
     const data=(rows[table]||[]).filter(r=>(!c.key||c.ids.includes(r[c.key]))&&(!honorOrderFilter||!c.or||orderMatches(r)));
     return Promise.resolve(resolve({data,count:data.length,error:null}));
   }};
 }}};
}

test('workshop fleet excludes other and unclassified assets before querying subordinate sources',async()=>{
 const {db,calls}=fakeDb();
 const result=await loadFleetDashboard(db,'org',now,null,false,access);
 assert.deepEqual(result.vehicles.map(v=>v.id),['same']);
 assert.equal(result.summary.total,1);
 assert.ok(calls.filter(c=>c.key).every(c=>c.ids.length===1&&c.ids[0]==='same'));
 assert.equal(result.vehicles[0].reportedEmail.state,'not_reported');
 // A response containing an outside-faena OT despite query policy fails closed.
 assert.equal(result.vehicles[0].openOrders,null);
 assert.equal(calls.find(c=>c.table==='maintenance_work_orders').or,access.orderFilter);
 assert.equal(result.reviewQueue.state,'scope_limited');
});
test('local OTs and explicitly assigned legacy OTs are counted, even with accidental wide flags',async()=>{
 const {db,calls}=fakeDb(true);
 const result=await loadFleetDashboard(db,'org',now,()=>true,true,access);
 assert.equal(result.vehicles[0].openOrders,2);
 assert.equal(result.summary.vehiclesWithOrders,1);
 assert.equal(result.reviewQueue.state,'scope_limited');
 assert.ok(!calls.some(c=>c.table==='motil_whatsapp_groups'||c.table==='motil_email_source_manifest'));
});
test('organization-wide existing access remains unchanged',async()=>{
 const {db}=fakeDb();
 const result=await loadFleetDashboard(db,'org',now);
 assert.equal(result.summary.total,3);
 assert.equal(result.vehicles[0].openOrders,3);
});
test('route authenticates active workshop identity and explicitly applies canonical scope',()=>{
 const route=readFileSync(new URL('../app/api/maintenance/fleet-dashboard/route.ts',import.meta.url),'utf8');
 assert.match(route,/scope.isWorkshopHead && !scope.personId/);
 assert.match(route,/workshopSiteFromKnownLocation\(location\) === scope.site/);
 assert.match(route,/workshopHeadOrderFilter\(scope\)/);
 assert.match(route,/workshopHeadCanAccessOrder\(scope, order\)/);
});
