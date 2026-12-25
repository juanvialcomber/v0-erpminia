import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildWorkshopLineage } from '../lib/maintenance/fleet-report-lineage.mjs';
import { buildFleetDashboard,loadFleetDashboard } from '../lib/maintenance/fleet-dashboard.mjs';

const now=Date.parse('2026-12-24T17:00:00Z');
const prior={candidate_asset_id:'asset-a',source_manifest_id:'manifest-a',source_file_sha256:'a'.repeat(64),asset_name_raw:'Excavadora sintética 1',mine_name:'Faena simulada',report_date:'2026-12-24',source_sheet:'Reporte Diario',source_row:7,meter_unit:'h',meter_value:500,next_maintenance_meter:750,last_maintenance_meter:500,maintenance_interval:250,reported_equipment_status:'FUERA DE SERVICIO',review_status:'needs_review',official_meter_written:false,evidence_status:'email_workbook_no_meter_photo'};
const newer={...prior,candidate_asset_id:null,source_manifest_id:'manifest-b',source_file_sha256:'b'.repeat(64),reported_equipment_status:'OPERATIVO'};
const profile={sender_verified:true,original_gmail_attachment_hash_verified:true,gmail_thread_id:'thread-synthetic'};
const oldManifest={id:'manifest-a',source_sha256:prior.source_file_sha256,attachment_index:0,download_state:'downloaded',gmail_message_id:'message-a',email_sent_at:'2026-12-24T10:30:00Z',source_profile:profile};
const currentManifest={id:'manifest-b',source_sha256:newer.source_file_sha256,attachment_index:0,download_state:'downloaded',gmail_message_id:'message-b',email_sent_at:'2026-12-24T13:55:00Z',source_profile:profile};
const receipt={review_status:'reviewed',declaration:'explicit_correction',predecessor_manifest_id:prior.source_manifest_id,predecessor_file_sha256:prior.source_file_sha256,corrected_file_sha256:newer.source_file_sha256,gmail_thread_id:profile.gmail_thread_id,predecessor_gmail_message_id:'message-a',corrected_gmail_message_id:'message-b',correction_message_evidence_sha256:'c'.repeat(64),mine_name:newer.mine_name,asset_name_raw:newer.asset_name_raw,report_date:newer.report_date,source_sheet:newer.source_sheet,source_row:newer.source_row};
const attested={...currentManifest,source_profile:{...profile,message_evidence_sha256:receipt.correction_message_evidence_sha256,workshop_correction_evidence_v1:[receipt]}};

test('actual source values remain side by side without claiming a correction or copying a candidate identity',()=>{
 const data=buildWorkshopLineage([prior],[newer],[currentManifest,oldManifest],now);
 assert.equal(data.state,'complete');
 assert.equal(data.cases.length,1);
 const c=data.cases[0];
 assert.equal(c.state,'candidate_correction');assert.equal(c.identityReviewRequired,true);
 assert.deepEqual(c.versions.map(v=>[v.manifestId,v.fileSha256,v.meter,v.status,v.linked]),[
  ['manifest-a',prior.source_file_sha256,500,'FUERA DE SERVICIO',true],
  ['manifest-b',newer.source_file_sha256,500,'OPERATIVO',false]]);
 assert.equal(newer.candidate_asset_id,null);
 assert.ok(!JSON.stringify(c).includes('asset-a'));
});
test('only explicit reviewed SHA-, row-, date-, and thread-bound declaration permits documented correction',()=>{
 const c=buildWorkshopLineage([prior],[newer],[oldManifest,attested],now).cases[0];
 assert.equal(c.state,'documented_correction');assert.equal(c.identityReviewRequired,true);assert.equal(c.versions[1].linked,false);
 const mismatches=[
  {...attested,source_profile:{...attested.source_profile,gmail_thread_id:'different'}},
  {...attested,source_profile:{...attested.source_profile,workshop_correction_evidence_v1:[{...receipt,source_row:8}]}},
  {...attested,source_profile:{...attested.source_profile,workshop_correction_evidence_v1:[{...receipt,corrected_file_sha256:'d'.repeat(64)}]}},
  {...attested,source_profile:{...attested.source_profile,workshop_correction_evidence_v1:[{...receipt,review_status:'pending'}]}},
  {...attested,source_profile:{...attested.source_profile,workshop_correction_evidence_v1:[receipt,receipt]}},
  {...attested,email_sent_at:'2026-12-24T10:00:00Z'}
 ];
 for(const m of mismatches)assert.notEqual(buildWorkshopLineage([prior],[newer],[oldManifest,m],now).cases[0].state,'documented_correction');
});
test('different readings or competing canonical identity can never be a correction',()=>{
 for(const [replacement,state] of [[{...newer,meter_value:520},'reading_conflict'],[{...newer,next_maintenance_meter:900},'report_conflict'],[{...newer,candidate_asset_id:'asset-b'},'identity_conflict']]){
  const c=buildWorkshopLineage([prior],[replacement],[oldManifest,attested],now).cases[0];
  assert.equal(c.state,state);
  assert.equal(c.versions.length,2);
 }
});
test('never compare differing internal report dates, rows, sites, names or duplicate originals',()=>{
 for(const replacement of [{...newer,report_date:'2026-12-22'},{...newer,source_row:8},{...newer,mine_name:'Another site'},{...newer,asset_name_raw:'Excavadora sintética 2'},{...newer,source_file_sha256:prior.source_file_sha256},{...newer,official_meter_written:true}]){
  assert.equal(buildWorkshopLineage([prior],[replacement],[oldManifest,attested],now).cases.length,0);
 }
});
test('a third version, missing manifest or truncated source cannot certify a correction',()=>{
 const third={...newer,source_manifest_id:'manifest-c',source_file_sha256:'d'.repeat(64),reported_equipment_status:'EN ESPERA'};
 const manifest3={...currentManifest,id:'manifest-c',source_sha256:third.source_file_sha256,email_sent_at:'2026-12-24T14:25:00Z',gmail_message_id:'message-c'};
 const data=buildWorkshopLineage([prior],[newer,third],[oldManifest,attested,manifest3],now);
 assert.equal(data.cases[0].state,'candidate_correction');assert.equal(data.cases[0].versions.length,3);
 const missing=buildWorkshopLineage([prior],[newer],[attested],now);
 assert.equal(missing.state,'partial');assert.equal(missing.cases[0].state,'candidate_correction');
 assert.equal(buildWorkshopLineage(null,[newer],[oldManifest,attested],now).state,'partial');
 assert.deepEqual(buildWorkshopLineage([prior],undefined,[oldManifest,attested],now),{state:'scope_limited',cases:[]});
});
const assets=[{id:'asset-a',name:'Excavadora simulada 1',asset_type:'fixed'}];
const sources={availability:[],preventive:[],calendar:[],orders:[],documents:[],runtime:[],planningMeter:[],reportedEmail:[prior],whatsapp:[],unlinkedEmail:[newer]};
test('dashboard projection adds evidence only: no official metrics or existing queues change',()=>{
 const noManifest=buildFleetDashboard(assets,sources,now);
 const confirmed=buildFleetDashboard(assets,{...sources,correctionManifests:[oldManifest,attested]},now);
 assert.equal(confirmed.correctionLineage.cases[0].state,'documented_correction');
 for(const key of ['vehicles','reportedEquipment','reviewQueue','summary','sourceStates'])assert.deepEqual(confirmed[key],noManifest[key]);
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(page,/WorkshopCorrectionReview lineage=\{data.correctionLineage\}/);assert.match(page,/No copiar el vínculo de otra versión/);
});
test('existing server entry point fetches exact bounded manifests only at organization-wide scope',async()=>{
 const calls=[];
 const byTable={canonical_assets_current:assets,asset_operational_state_v1:[],preventive_maintenance_hour_status_v1:[],preventive_maintenance_schedules:[],maintenance_work_orders:[],module_documents:[],asset_runtime_summary_v1:[],planning_asset_meter_readings:[],motil_email_equipment_meter_stage:[prior,newer],motil_email_source_manifest:[oldManifest,attested].map(m=>({...m,sender_verified:m.source_profile.sender_verified,original_hash_verified:m.source_profile.original_gmail_attachment_hash_verified,gmail_thread_id:m.source_profile.gmail_thread_id,message_evidence_sha256:m.source_profile.message_evidence_sha256,correction_receipts:m.source_profile.workshop_correction_evidence_v1}))};
 const db={from(table){const c={table,eq:[],in:[],is:[]};calls.push(c);return {select(){return this;},eq(...v){c.eq.push(v);return this;},in(...v){c.in.push(v);return this;},is(...v){c.is.push(v);return this;},gte(){return this;},lte(){return this;},not(){return this;},order(){return this;},limit(){return this;},then(resolve){const data=(byTable[table]||[]).filter(r=>c.in.every(([key,values])=>values.includes(r[key]))&&c.is.every(([key,value])=>r[key]===value));return Promise.resolve(resolve({data,count:data.length,error:null}));}};}};
 const limited=await loadFleetDashboard(db,'synthetic-org',now,null,false);
 assert.equal(limited.correctionLineage.state,'scope_limited');assert.ok(!calls.some(c=>c.table==='motil_email_source_manifest'));
 calls.length=0;
 const wide=await loadFleetDashboard(db,'synthetic-org',now,null,true);
 assert.equal(wide.correctionLineage.cases[0].state,'documented_correction');
 const read=calls.find(c=>c.table==='motil_email_source_manifest');
 assert.deepEqual(read.eq,[['organization_id','synthetic-org']]);
 assert.deepEqual(new Set(read.in[0][1]),new Set(['manifest-a','manifest-b']));
});

test('candidate shows exact actionable evidence without reading raw messages or changing state',()=>{
 const emptyProfiles=[oldManifest,currentManifest].map(m=>({...m,source_profile:{}}));
 const c=buildWorkshopLineage([prior],[newer],emptyProfiles,now).cases[0];
 assert.deepEqual(c.missingEvidence,['sender','attachment','thread_order','message_evidence','review_receipt']);
 assert.equal(c.state,'candidate_correction');
 const prepared=buildWorkshopLineage([prior],[newer],[oldManifest,{...currentManifest,source_profile:{...profile,message_evidence_sha256:receipt.correction_message_evidence_sha256}}],now).cases[0];
 assert.deepEqual(prepared.missingEvidence,['review_receipt']);
 const certified=buildWorkshopLineage([prior],[newer],[oldManifest,attested],now).cases[0];
 assert.deepEqual(certified.missingEvidence,[]);
 const incomplete=buildWorkshopLineage([prior],[newer],[attested],now).cases[0];
 assert.deepEqual(incomplete.missingEvidence,['original_manifest','source_completeness']);
 const duplicateReceipt={...attested,source_profile:{...attested.source_profile,workshop_correction_evidence_v1:[receipt,receipt]}};
 assert.deepEqual(buildWorkshopLineage([prior],[newer],[oldManifest,duplicateReceipt],now).cases[0].missingEvidence,['review_receipt']);
 assert.deepEqual(buildWorkshopLineage([prior],[{...newer,meter_value:520}],[oldManifest,attested],now).cases[0].missingEvidence,[]);
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(page,/Evidencia pendiente/);assert.match(page,/item.missingEvidence.map/);
});
