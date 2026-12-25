import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeRecoveryRows,decodeRecoveryRows,createRecoveryReceipt,runTransferRecovery,RECOVERY_VERSION,RECOVERY_RAW_LIMIT} from '../lib/bodega/historical-transfer-recovery.mjs';
const rows=Array.from({length:1000},(_,i)=>({sheet:'Check',row:i+2,sku:'SKU1',description:'material á'.repeat(30),quantity:2,rawQuantity:'2',origin:'Central',destination:'Peumo',unit:'Unidad',dateReference:'2026-01-01',reference:'R'.repeat(180),originHint:null,destinationHint:null,reasons:['unit_not_verified','destination_not_matched'],canonicalProductId:null,originWarehouseCode:'002',destinationWarehouseCode:null,state:'review_required'}));
const result={status:'review_required',rows,warnings:['candidate_limit_exceeded'],sheet_count:3,candidate_count:rows.length,review_count:rows.length,format_profile:{version:'transfer-format-v1'},error_code:null};
test('lossless bounded compressed recovery preserves every classified row and proof',()=>{
 const raw=Buffer.byteLength(JSON.stringify(rows));
 assert.ok(raw>500000&&raw<=RECOVERY_RAW_LIMIT);
 const {chunks,manifest}=encodeRecoveryRows(rows);
 assert.ok(chunks.length>1&&chunks.length<=8);
 assert.ok(Buffer.byteLength(JSON.stringify(chunks))<=500000);
 assert.deepEqual(decodeRecoveryRows(chunks,manifest),rows);
 const recovered=createRecoveryReceipt(result,'failed-v1');
 assert.equal(recovered.status,'review_required');
 assert.equal(recovered.candidate_count,1000);
 assert.equal(recovered.format_profile.recovery.baselineReceiptId,'failed-v1');
 assert.equal(recovered.format_profile.recovery.movementCount,0);
 assert.equal(recovered.format_profile.recovery.stockChanged,false);
 assert.deepEqual(decodeRecoveryRows(recovered.rows,recovered.format_profile.recovery),rows);
 assert.equal(result.rows,rows);
});
test('digest, ordering, count, limits and compressed corruption fail closed',()=>{
 const {chunks,manifest}=encodeRecoveryRows(rows);
 const altered=structuredClone(chunks);altered[0].sha256='0'.repeat(64);
 assert.throws(()=>decodeRecoveryRows(altered,manifest),/recovery_receipt_invalid/);
 assert.throws(()=>decodeRecoveryRows([...chunks].reverse(),manifest),/recovery_receipt_invalid/);
 assert.throws(()=>decodeRecoveryRows(chunks,{...manifest,rowCount:manifest.rowCount-1}),/recovery_receipt_invalid/);
 const bad=structuredClone(chunks);bad[0].data='AAAA';
 assert.throws(()=>decodeRecoveryRows(bad,{...manifest,encodedBytes:Buffer.byteLength(JSON.stringify(bad))}),/recovery_receipt_invalid/);
 assert.throws(()=>encodeRecoveryRows([{a:'small'}]),/recovery_original_limit_not_reproduced/);
 assert.throws(()=>encodeRecoveryRows([{a:'a'.repeat(RECOVERY_RAW_LIMIT+1)}]),/recovery_payload_limit/);
});
const stage={id:'recovery',organization_id:'org',intake_item_id:'source',source_sha256:'a'.repeat(64),attempts:0,status:'pending'};
function harness({count=1,baseline=true}={}){
 const calls=[];
 const db={from(table){
  assert.equal(table,'bodega_transfer_document_review_stage');
  const c={filters:[],mode:'read',data:null};calls.push(c);
  return {
   select(_cols,opts){if(opts?.head)c.mode='count';return this;},eq(k,v){c.filters.push([k,v]);return this;},
   lt(){return this;},or(){return this;},order(){return this;},limit(){return this;},
   update(data){c.mode='write';c.data=data;return this;},
   async maybeSingle(){
    if(c.mode==='write')return {data:{id:'recovery',...c.data},error:null};
    if(c.filters.some(([k,v])=>k==='parser_version'&&v==='transfer-review-v1'))return {data:baseline?{id:'failed-v1',status:'failed',error_code:'review_payload_limit'}:null,error:null};
    return {data:stage,error:null};
   },
   then(resolve){return Promise.resolve(c.mode==='count'?{count,error:null}:{error:null}).then(resolve);},
  };
 }};
 return {db,calls};
}
test('recovery only runs one explicit admission and exact failed v1 source; all mutations version-scoped',async()=>{
 const h=harness();let processed=0;
 const out=await runTransferRecovery(h.db,0,{now:()=>1000,processDocument:async s=>{assert.equal(s.source_sha256,stage.source_sha256);processed++;return result;}});
 assert.deepEqual(out,{processed:1,failed:0,error:null});
 assert.equal(processed,1);
 const writes=h.calls.filter(c=>c.mode==='write');
 assert.equal(writes.length,3);
 assert.ok(writes.every(c=>c.filters.some(([k,v])=>k==='parser_version'&&v===RECOVERY_VERSION)));
 const baseline=h.calls.find(c=>c.filters.some(([k,v])=>k==='parser_version'&&v==='transfer-review-v1'));
 assert.ok(baseline.filters.some(([k,v])=>k==='source_sha256'&&v===stage.source_sha256));
 assert.ok(baseline.filters.some(([k,v])=>k==='error_code'&&v==='review_payload_limit'));
 assert.deepEqual(decodeRecoveryRows(writes.at(-1).data.rows,writes.at(-1).data.format_profile.recovery),rows);
 assert.ok(writes.at(-1).filters.some(([k])=>k==='lease_token'));
 const blocked=harness({baseline:false});
 assert.deepEqual(await runTransferRecovery(blocked.db,0,{now:()=>1000,processDocument:async()=>{throw Error('unexpected');}}),{processed:0,failed:1,error:null});
 assert.equal(blocked.calls.at(-1).data.error_code,'recovery_baseline_unverified');
 for(const [count,error] of [[0,null],[2,'recovery_sample_limit']]){
  const gate=harness({count});
  assert.deepEqual(await runTransferRecovery(gate.db,0,{now:()=>1000,processDocument:async()=>{throw Error('unexpected');}}),{processed:0,failed:0,error});
  assert.equal(gate.calls.length,1);
 }
});

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function apiHarness({admin,corrupt=false}){
 const recovered=createRecoveryReceipt(result,'00000000-0000-4000-8000-000000000001');
 const source='00000000-0000-4000-8000-000000000003', hash='a'.repeat(64);
 const baseline={id:'00000000-0000-4000-8000-000000000001',intake_item_id:source,source_sha256:hash,parser_version:'transfer-review-v1',status:'failed',candidate_count:null,review_count:null,error_code:'review_payload_limit'};
 const row={id:'00000000-0000-4000-8000-000000000002',intake_item_id:source,source_sha256:hash,parser_version:RECOVERY_VERSION,original_name:'synthetic.xlsx',...recovered};
 if(corrupt)row.format_profile.recovery.sha256='0'.repeat(64);
 let reads=0;
 const db={from(table){reads++;const filters={};return {
  select(){return this;},eq(k,v){filters[k]=v;return this;},in(){return this;},ilike(){return this;},order(){return this;},limit(){return this;},
  then(resolve){const data=table==='document_intake_items'?null:filters.parser_version===RECOVERY_VERSION?[row]:[baseline];return Promise.resolve({data,count:1,error:null}).then(resolve);},
  async maybeSingle(){return {data:row,error:null};},
 };}};
 const module={exports:{}};
 const code=ts.transpileModule(readFileSync('app/api/bodega/historical-transfers/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const modules={
  'next/server':{NextResponse:{json(body,opts={}){return {body,status:opts.status??200};}}},
  '@/lib/api/module-access':{MODULE_KEYS:{BODEGA_INVENTARIO:'bodega'},requireModuleAccess:async()=>({authorized:true,organizationId:'org',user:{id:'user'}})},
  '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,organizationId:'org',userId:'user',supabase:db})},
  '@/lib/api/guard':{requireAdmin:async()=>({authorized:admin,organizationId:'org'})},
  '@/lib/bodega/historical-transfer-review.mjs':{PARSER_VERSION:'transfer-review-v1'},
  '@/lib/bodega/historical-transfer-recovery.mjs':{RECOVERY_VERSION,decodeRecoveryRows},
 };
 runInNewContext(code,{module,exports:module.exports,require:name=>modules[name],URL});
 return {GET:module.exports.GET,detail:{nextUrl:new URL('https://example.test/api/bodega/historical-transfers?id='+row.id)},summary:{nextUrl:new URL('https://example.test/api/bodega/historical-transfers')},reads:()=>reads};
}
test('summary keeps failed v1 and recovery separate; only existing admin sees verified decoded evidence',async()=>{
 const user=apiHarness({admin:false});
 const summary=await user.GET(user.summary);
 assert.equal(summary.status,200);assert.equal(summary.body.summary.staged,1);assert.equal(summary.body.summary.failed,1);
 assert.equal(summary.body.recovery.staged,1);assert.equal(summary.body.recovery.candidates,1000);
 assert.equal(summary.body.recoveryDocuments.length,0);
 const before=user.reads();assert.equal((await user.GET(user.detail)).status,403);assert.equal(user.reads(),before);
 const admin=apiHarness({admin:true});
 const detail=await admin.GET(admin.detail);
 assert.equal(detail.status,200);assert.equal(detail.body.detail.isRecovery,true);
 assert.equal(JSON.stringify(detail.body.detail.rows),JSON.stringify(rows));
 assert.equal('format_profile' in detail.body.detail,false);
 assert.equal('encoding' in detail.body.detail.rows[0],false);
 const bad=apiHarness({admin:true,corrupt:true});const invalid=await bad.GET(bad.summary);assert.equal(invalid.status,200);assert.equal(invalid.body.summary.staged,1);assert.equal(invalid.body.recovery.candidates,0);assert.equal(invalid.body.recovery.unverified,1);assert.equal((await bad.GET(bad.detail)).status,503);
});
