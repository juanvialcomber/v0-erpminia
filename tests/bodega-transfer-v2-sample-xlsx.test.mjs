import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as XLSX from 'xlsx';
import {processSampleV2} from '../lib/bodega/historical-transfer-sample-v2.mjs';
test('sample uses actual XLSX bytes, exact prior source hash and independent review groups',async()=>{
 const book=XLSX.utils.book_new();
 for(const [name,rows] of [
  ['Entregar',[['Producto','Cantidad','Descripción'],['SKU001',3,'P']]],
  ['Check',[['Producto','Descripción','Cantidad'],['SKU001','P',3]]],
  ['Label',[['Producto','Descripción','Cantidad'],['SKU001','P',3]]],
 ])XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),name);
 const bytes=Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true}));
 const hash=createHash('sha256').update(bytes).digest('hex');let downloads=0;
 const calls=[];
 const db={from(table){
  const filters=[];calls.push({table,filters});
  return {
   select(){return this;},eq(key,value){filters.push([key,value]);return this;},ilike(){return this;},in(){return this;},
   async maybeSingle(){
    if(table==='bodega_transfer_document_review_stage')return {data:{id:'v1',status:'review_required',candidate_count:0,format_profile:{version:'transfer-format-v1'}},error:null};
    if(table==='document_intake_items')return {data:{id:'orig',sha256:hash,file_size_bytes:bytes.length,storage_bucket:'document-intake',storage_path:'synthetic.xlsx',original_name:'synthetic.xlsx'},error:null};
    throw new Error('unexpected table');
   },
   then(resolve){
    const data=table==='bodega_transfer_review_catalog_service_v1'?[{id:'p1',normalized_sku:'SKU001',unit:'Unidad'}]:[];
    return Promise.resolve({data,count:data.length,error:null}).then(resolve);
   },
  };
 },storage:{from(){return {async download(){downloads++;return {data:new Blob([bytes]),error:null};}};}}};
 const result=await processSampleV2(db,{id:'v2',organization_id:'org',intake_item_id:'orig',source_sha256:hash});
 assert.equal(downloads,1);
 assert.equal(result.candidate_count,1);
 assert.equal(result.format_profile.v2Comparison.observationCount,2);
 assert.equal(result.format_profile.v2Comparison.possibleDuplicateGroupCount,1);
 assert.equal(result.format_profile.v2Comparison.baselineReceiptId,'v1');
 assert.ok(calls[0].filters.some(([key,value])=>key==='source_sha256'&&value===hash));
 assert.ok(calls[0].filters.some(([key,value])=>key==='parser_version'&&value==='transfer-review-v1'));
 assert.equal(result.rows[0].approvedQuantity,null);
});
