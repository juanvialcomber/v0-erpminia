import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildDocumentaryQA,documentaryManifestIds} from '../lib/maintenance/fleet-documentary-qa.mjs';
import {buildFleetDashboard} from '../lib/maintenance/fleet-dashboard.mjs';
const now=Date.parse('2026-12-26T11:00:00Z'),day='2026-12-24';
const sample={candidate_asset_id:'asset-a',asset_name_raw:'Equipo sintético A',mine_name:'Faena simulada',source_manifest_id:'m1',source_file_sha256:'a'.repeat(64),source_sheet:'Reporte Diario',source_row:5,report_date:day,meter_unit:'h',meter_value:1200,previous_meter_value:1150,previous_meter_date:'2026-12-23',maintenance_interval:250,last_maintenance_meter:1000,next_maintenance_meter:1250,reported_equipment_status:'Operativo',official_meter_written:false,review_status:'needs_review',evidence_status:'email_workbook_no_meter_photo'};
const manifest={id:'m1',source_sha256:sample.source_file_sha256,source_cutoff_date:day,source_size_bytes:100,attachment_index:0,filename:'Reporte sintético.xlsx',domain:'maintenance_daily_report',download_state:'downloaded',ingest_state:'staged',gmail_message_id:'123456789abcdef0',sender_verified:true,original_hash_verified:true};
const build=(rs=[sample],unlinked=[],ms=[manifest])=>buildDocumentaryQA(rs,unlinked,ms,now);
const status=(r,m=manifest)=>build([r],[],[m]).documents[0].rows[0].status;
test('complete original evidence with consistent staging is documentary only and link is fixed to Gmail',()=>{
 const res=build();assert.equal(res.state,'complete');assert.equal(res.summary.rowCount,1);assert.equal(res.summary.counts.evidence_verified,1);assert.equal(res.documents[0].originalUrl,'https://mail.google.com/mail/u/0/#all/123456789abcdef0');assert.equal(res.documents[0].originalVerified,true);
 assert.ok(!JSON.stringify(res).includes('asset-a'));assert.ok(!JSON.stringify(res).includes('Equipo sintético A'));
 assert.equal(status({...sample,meter_value:0,last_maintenance_meter:0,next_maintenance_meter:250,previous_meter_value:0}),'evidence_verified');
});
test('partial and restricted sources never masquerade as an empty valid portfolio',()=>{
 assert.deepEqual(buildDocumentaryQA([sample],undefined,[],now),{state:'scope_limited',summary:null,documents:[]});
 for(const args of [[null,[],[]],[[],null,[]],[[],[],null]])assert.deepEqual(buildDocumentaryQA(...args,now),{state:'partial',summary:null,documents:[]});
 const r=build([],[],[]);assert.equal(r.state,'complete');assert.equal(r.summary.rowCount,0);
});
test('invalid duplicate, official, or source-incomplete rows never get counted as verified',()=>{
 for(const row of [{...sample,official_meter_written:true},{...sample,review_status:'accepted'},{...sample,source_file_sha256:'missing'},{...sample,report_date:'2026-12-31x'}]){
  const r=build([row]);assert.equal(r.state,'partial');assert.equal(r.summary,null);
 }
 assert.equal(build([sample,sample]).summary,null);assert.equal(build([sample],[],[manifest,manifest]).summary,null);
});
test('documentary verification requires matching downloaded staged manifest, source date, size and attested original',()=>{
 for(const m of [{...manifest,original_hash_verified:false},{...manifest,sender_verified:false},{...manifest,source_size_bytes:null},{...manifest,source_cutoff_date:'2026-12-23'},{...manifest,source_sha256:'b'.repeat(64)},{...manifest,download_state:'pending'},{...manifest,ingest_state:'catalogued'},{...manifest,domain:'other'},{...manifest,attachment_index:null}]){
  const r=build([sample],[],[m]);assert.equal(r.summary.counts.evidence_verified,0);assert.equal(r.documents[0].originalVerified,false);
 }
 const r=build([sample],[],[]);assert.equal(r.state,'partial');assert.equal(r.documents[0].originalUrl,null);
 assert.equal(build([sample],[],[{...manifest,gmail_message_id:'https://evil.example/a'}]).documents[0].originalUrl,null);
});
test('unit annual and unknown identities are deliberately not official evidence',()=>{
 assert.equal(status({...sample,meter_unit:'Anual'}),'not_applicable');
 assert.equal(status({...sample,meter_unit:'unknown'}),'review');
 const row={...sample,candidate_asset_id:null};const r=build([],[row]);assert.equal(r.summary.counts.identity_pending,1);assert.equal(r.summary.identityPending,1);
 assert.equal(status({...sample,review_reason:'IDENTITY_BLOCKED'}),'identity_pending');
});
test('actual numeric conflicts and missing fields are actionable without changing values',()=>{
 const variants=[
  {meter_value:-1},{meter_value:1100},{last_maintenance_meter:1300},{previous_meter_date:'2026-12-25'},{next_maintenance_meter:1300},{maintenance_interval:0},{reported_issue:'Horómetro no funciona'},{review_reason:'METER_BLOCKED'},
 ];
 for(const patch of variants)assert.equal(status({...sample,...patch}),'contradiction',JSON.stringify(patch));
 for(const patch of [{previous_meter_date:null},{previous_meter_value:null},{meter_value:null},{review_reason:'PLAN_REVIEW'},{review_reason:'CACHE_DISCREPANCY'}])assert.equal(status({...sample,...patch}),'review');
});
test('independent original versions with same printed site/name/date hold both, never resolve by latest email',()=>{
 const other={...sample,source_manifest_id:'m2',source_file_sha256:'b'.repeat(64),source_row:6,meter_value:1250};
 const m2={...manifest,id:'m2',source_sha256:other.source_file_sha256};
 const r=build([sample,other],[],[manifest,m2]);assert.equal(r.summary.counts.contradiction,2);assert.equal(r.documents.length,2);
 assert.equal(r.documents[0].rows[0].flags[0],'version_conflict');
 const disjoint=build([sample,{...other,mine_name:'Otra faena'}],[],[manifest,m2]);assert.equal(disjoint.summary.counts.contradiction,0);
 const equal=build([sample,{...other,meter_value:1200}],[],[manifest,m2]);assert.equal(equal.summary.counts.evidence_verified,2);
});
test('bounded lookup only exact source refs in the 30-day interval',()=>{
 assert.deepEqual(documentaryManifestIds([sample,{...sample,source_manifest_id:'old',report_date:'2026-11-01'}],[],now),['m1']);
 assert.deepEqual(documentaryManifestIds([sample],undefined,now),[]);
});
test('the existing fleet official metrics and review queue do not depend on documentary QA',()=>{
 const a=[{id:'asset-a',name:'Camión sintético',asset_type:'truck',is_active:true}];
 const src={availability:[],preventive:[],calendar:[],orders:[],documents:[],runtime:[],planningMeter:[],reportedEmail:[sample],whatsapp:[],unlinkedEmail:[],correctionManifests:[]};
 const x=buildFleetDashboard(a,src,now),y=buildFleetDashboard(a,{...src,documentaryManifests:[manifest]},now);
 for(const key of ['vehicles','reportedEquipment','reviewQueue','correctionLineage','summary','sourceStates'])assert.deepEqual(x[key],y[key]);
 assert.equal(y.documentaryQA.summary.counts.evidence_verified,1);
});
test('existing dashboard shows scoped read-only labels, source link and bounded pagination',()=>{
 const page=readFileSync(new URL('../app/dashboard/mantenimiento/vehiculos/page.tsx',import.meta.url),'utf8');
 assert.match(page,/DocumentaryQAReview qa=\{data.documentaryQA\}/);assert.match(page,/Original: \{/);assert.match(page,/rel="noopener noreferrer"/);assert.match(page,/pageSize=8/);assert.match(page,/pageSize=12/);assert.match(page,/No autoriza lectura oficial/);
 const lib=readFileSync(new URL('../lib/maintenance/fleet-dashboard.mjs',import.meta.url),'utf8');
 assert.match(lib,/if\(includeReportedEquipment\)\{\s*const ids=documentaryManifestIds/);assert.match(lib,/\.eq\('organization_id',organizationId\)\.in\('id',batch\)\.limit\(SOURCE_LIMIT\)/);
 assert.doesNotMatch(lib,/\.insert\(|\.update\(|\.upsert\(|\.delete\(/);
});
