import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {createHash} from 'node:crypto';
import {readHistoricalTransferSheets} from '../lib/bodega/historical-transfer-xlsx.mjs';
import {profileTransferFormat} from '../lib/bodega/historical-transfer-format.mjs';
import {SELECTIVE_VERSION,selectSelectiveCohort,processSelectiveV2,decodeSelectiveGroups} from '../lib/bodega/historical-transfer-selective.mjs';
test('real XLSX selective cohort verifies profile and hash; never parses auxiliary/unselected listings',async()=>{
 const book=XLSX.utils.book_new();
 for(const [name,rows] of [
  ['Check',[['Producto',null,'Descripción','Qty'],['A',null,'Part',2]]],
  ['Entregar',[['Producto','Cantidad','Descripción'],['A',4,'Part']]],
  ['Label',[['Producto','Descripción','Cantidad'],['A','Part',8]]],
  ['Other',[['SKU','Descripción','Qty'],['A','Part',10]]],
 ])XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),name);
 const bytes=Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true})),sha=createHash('sha256').update(bytes).digest('hex');
 const parsed=readHistoricalTransferSheets(bytes);
 const base={id:'v1',intake_item_id:'original',source_sha256:sha,parser_version:'transfer-review-v1',status:'review_required',candidate_count:0,format_profile:profileTransferFormat(parsed.sheets)};
 const selected=selectSelectiveCohort([base])[0];assert.equal(selected.signatureCount,2);
 const deploymentSha='a'.repeat(40),now=()=>Date.parse('2026-01-01T00:01:00Z');
 const stage={id:'selective',organization_id:'org',intake_item_id:'original',source_sha256:sha,format_profile:{selectiveAdmission:{version:SELECTIVE_VERSION,...selected,deploymentSha,windowStart:'2026-01-01T00:00:00Z',windowEnd:'2026-01-01T00:20:00Z'}}};
 let downloads=0;
 const db={from(table){
  const filters=[];
  return {select(){return this;},eq(k,v){filters.push([k,v]);return this;},ilike(){return this;},in(){return this;},
   async maybeSingle(){
    if(table==='bodega_transfer_document_review_stage')return {data:base,error:null};
    if(table==='document_intake_items')return {data:{id:'original',sha256:sha,file_size_bytes:bytes.length,storage_bucket:'document-intake',storage_path:'synthetic.xlsx',original_name:'synthetic.xlsx'},error:null};
    throw Error('unexpected maybeSingle');
   },
   then(resolve){
    if(filters.some(([k,v])=>k==='parser_version'&&v==='transfer-review-v2'))return Promise.resolve({count:0,error:null}).then(resolve);
    const data=table==='bodega_transfer_review_catalog_service_v1'?[{id:'p',normalized_sku:'A',unit:'Unidad'}]:[];
    return Promise.resolve({data,count:data.length,error:null}).then(resolve);
   }};
 },storage:{from(){return {async download(){downloads++;return {data:new Blob([bytes]),error:null};}};}}};
 const result=await processSelectiveV2(db,stage,{now,deploymentSha});
 assert.equal(downloads,1);assert.equal(result.candidate_count,1);assert.equal(result.format_profile.selectiveComparison.observationCount,2);
 assert.deepEqual(decodeSelectiveGroups(result.rows,result.format_profile.selectiveComparison.manifest)[0].observations.map(r=>r.quantity),[2,4]);
});
