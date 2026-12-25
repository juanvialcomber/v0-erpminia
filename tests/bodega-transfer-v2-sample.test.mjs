import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {processSampleV2,runTransferV2Sample} from '../lib/bodega/historical-transfer-sample-v2.mjs';
const bytes=Buffer.from('synthetic workbook bytes');
const sha=createHash('sha256').update(bytes).digest('hex');
const stage={id:'v2-receipt',organization_id:'org',intake_item_id:'original',source_sha256:sha,status:'pending',attempts:0};
const sheet=(name,rows)=>({name,matrix:rows.map(row=>row.map(v=>({v})))});
function harness({predecessor=true,badHash=false,admitted=1,pendingStages=[]}={}){
 const calls=[],states=[...pendingStages];let downloads=0;
 function from(table){
  const call={table,mode:'select',filters:[],data:null};calls.push(call);
  const chain={
   select(_columns,opts){if(opts?.head)call.mode='count';return this;},
   eq(key,value){call.filters.push([key,value]);return this;},
   ilike(key,value){call.filters.push([key,value]);return this;},
   lt(key,value){call.filters.push([key,value]);return this;},
   or(){return this;},order(){return this;},limit(){return this;},
   in(key,values){call.filters.push([key,values]);return this;},
   update(data){call.mode='update';call.data=data;return this;},
   async maybeSingle(){
    if(table==='document_intake_items')return {data:{id:'original',sha256:sha,file_size_bytes:bytes.length,storage_bucket:'document-intake',storage_path:'synthetic.xlsx',original_name:'synthetic.xlsx'},error:null};
    if(call.filters.some(([key,value])=>key==='parser_version'&&value==='transfer-review-v1'))return {data:predecessor?{id:'v1-receipt',candidate_count:0,status:'review_required',format_profile:{version:'transfer-format-v1'}}:null,error:null};
    if(call.mode==='update')return {data:{id:'v2-receipt'},error:null};
    return {data:states.shift()??null,error:null};
   },
   then(resolve){
    if(table==='bodega_transfer_review_catalog_service_v1')return Promise.resolve({data:[{id:'p1',normalized_sku:'SKU001',unit:'Unidad'}],count:1,error:null}).then(resolve);
    if(table==='warehouses')return Promise.resolve({data:[],count:0,error:null}).then(resolve);
    if(call.mode==='count')return Promise.resolve({count:admitted,error:null}).then(resolve);
    return Promise.resolve({error:null}).then(resolve);
   },
  };
  return chain;
 }
 const db={from,storage:{from(bucket){assert.equal(bucket,'document-intake');return {async download(){downloads++;const data=badHash?Buffer.from('x'.repeat(bytes.length)):bytes;return {data:new Blob([data]),error:null};}};}}};
 return {db,calls,downloads:()=>downloads};
}
test('sample compares one hash-verified source with its prior V1 receipt; no stage writes during read',async()=>{
 const h=harness();
 const readSheets=async()=>({sheets:[sheet('Entregar',[['Producto','Cantidad','Descripción'],['SKU001',2,'P']]),sheet('Check',[['Producto','Descripción','Cantidad'],['SKU001','P',2]]),sheet('Label',[['Producto','Descripción','Cantidad'],['SKU001','P',2]])],sheetCount:3});
 const result=await processSampleV2(h.db,stage,{readSheets});
 assert.equal(h.downloads(),1);
 assert.equal(result.candidate_count,1);
 assert.equal(result.review_count,1);
 assert.equal(result.format_profile.v2Comparison.baselineReceiptId,'v1-receipt');
 assert.equal(result.format_profile.v2Comparison.observationCount,2);
 assert.equal(result.format_profile.v2Comparison.possibleDuplicateGroupCount,1);
 assert.equal(result.rows[0].approvedQuantity,null);
 assert.ok(h.calls.every(call=>call.mode!=='update'));
 assert.equal(result.format_profile.v2Comparison.movementCount,0);
});
test('sample requires V1 profiled receipt and exact source hash before parsing',async()=>{
 const missing=harness({predecessor:false});
 const readSheets=()=>{throw new Error('unexpected parse');};
 await assert.rejects(processSampleV2(missing.db,stage,{readSheets}),/v1_receipt_unverified/);
 assert.equal(missing.downloads(),0);
 const mismatched=harness({badHash:true});
 await assert.rejects(processSampleV2(mismatched.db,stage,{readSheets}),/hash_or_size_mismatch/);
});
test('sample does nothing without admissions, above six sources, or when V1 budget has elapsed',async()=>{
 for(const [count,error] of [[0,null],[7,'v2_sample_limit']]){
  const h=harness({admitted:count});
  assert.deepEqual(await runTransferV2Sample(h.db,0,{now:()=>1000,processDocument:()=>{throw new Error('unexpected read');}}),{processed:0,failed:0,error});
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].mode,'count');
 }
 const h=harness();
 await runTransferV2Sample(h.db,0,{now:()=>70000});
 assert.equal(h.calls.length,0);
});
test('at most two version-scoped claims and receipts per cut, never updates V1',async()=>{
 const h=harness({admitted:6,pendingStages:[stage,{...stage,id:'v2-receipt-2'},{...stage,id:'v2-receipt-3'}]});
 const result=await runTransferV2Sample(h.db,0,{now:()=>1000,processDocument:async()=>({status:'review_required',candidate_count:1,review_count:1})});
 assert.equal(result.processed,2);
 const writes=h.calls.filter(call=>call.mode==='update');
 assert.equal(writes.length,5);
 assert.ok(writes.every(call=>call.filters.some(([key,value])=>key==='parser_version'&&value==='transfer-review-v2')));
 assert.ok(writes.filter(call=>call.data.status==='review_required').every(call=>call.filters.some(([key])=>key==='lease_token')));
});
