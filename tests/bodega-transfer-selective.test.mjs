import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {profileTransferFormat} from '../lib/bodega/historical-transfer-format.mjs';
import {selectOperationalProfileSignatures,parseTransferEvidenceV2} from '../lib/bodega/historical-transfer-review-v2.mjs';
import {SELECTIVE_VERSION,selectSelectiveCohort,encodeSelectiveGroups,decodeSelectiveGroups,checkSelectiveAdmission,processSelectiveV2,runTransferV2Selective} from '../lib/bodega/historical-transfer-selective.mjs';
const sheet=(name,values,extra={})=>({name,matrix:values.map(row=>row.map(v=>v&&typeof v==='object'?v:{v})),...extra});
const sheets=[
 sheet('Check',[['Producto',null,'Descripción','Qty'],['A',null,'Part',2]]),
 sheet('Entregar',[['Producto','Cantidad','Descripción'],['A',4,'Part']]),
 sheet('GD Traslado',[['Producto','Descripción','Cantidad',null,'Número','Fecha',null,null,null,null,null,'Bodega'],['A','Part',6]]),
 sheet('Label',[['Producto','Descripción','Cantidad'],['A','Part',8]]),
 sheet('Other',[['SKU','Descripción','Qty'],['A','Part',10]]),
];
const profile=profileTransferFormat(sheets),base={id:'v1',intake_item_id:'source',source_sha256:'a'.repeat(64),parser_version:'transfer-review-v1',status:'review_required',candidate_count:0,format_profile:profile};
const selected=selectSelectiveCohort([base])[0];
const deploymentSha='b'.repeat(40),timestamp=Date.parse('2026-01-01T00:01:00Z');
const admission={version:SELECTIVE_VERSION,...selected,sourceSha256:base.source_sha256,deploymentSha,windowStart:'2026-01-01T00:00:00Z',windowEnd:'2026-01-01T00:30:00Z'};
const stage={id:'new',organization_id:'org',intake_item_id:'source',source_sha256:base.source_sha256,attempts:0,status:'pending',format_profile:{selectiveAdmission:admission}};
const observation=(extra={})=>({role:'check',kind:'verification_list',state:'review_required',reasons:['document_requires_review'],sku:'A',canonicalProductId:'p',quantity:2,...extra});
const group=observations=>({canonicalProductId:'p',observations,observationCount:observations.length,status:'review_required',approvedQuantity:null});
test('exact literal row-one operational profiles; hidden, formulas, auxiliary and purchase register excluded',()=>{
 const signatures=selectOperationalProfileSignatures(profile);
 assert.deepEqual(signatures.map(s=>[s.sheetOrdinal,s.role,s.kind]),[[1,'check','verification_list'],[2,'entregar','dispatch_list']]);
 const altered=structuredClone(profile);altered.sheets[0].candidates.find(x=>x.row===1).labels[0].formula=true;
 assert.deepEqual(selectOperationalProfileSignatures(altered).map(s=>s.sheetOrdinal),[2]);
 const hidden=structuredClone(profile);hidden.sheets[0].hidden=true;assert.deepEqual(selectOperationalProfileSignatures(hidden).map(s=>s.sheetOrdinal),[2]);
 const incomplete=structuredClone(profile);incomplete.sheets[0].candidates.find(x=>x.row===1).labelCount++;
 assert.deepEqual(selectOperationalProfileSignatures(incomplete).map(s=>s.sheetOrdinal),[2]);
 const actual=parseTransferEvidenceV2(sheets,'synthetic.xlsx',[{id:'p',normalized_sku:'A',unit:'Unidad'}],[],{allowedSheetOrdinals:new Set([1,2])});
 assert.equal(actual.observationCount,2);assert.equal(actual.reviewGroupCount,1);
 assert.deepEqual(actual.groups[0].observations.map(x=>x.sheetOrdinal),[1,2]);
 assert.equal(actual.approvedMovementCount,undefined);assert.equal(actual.movementCount,0);
});
test('cohort limited to 12 conservative Check signatures, deterministic hash order, excludes any prior V2 intake',()=>{
 const check=profileTransferFormat([sheets[0]]),entregar=profileTransferFormat([sheets[1]]),gd=profileTransferFormat([sheet('GD Traslado',[['Producto','Descripción','Cantidad'],['A','Part',2]])]);
 const rows=Array.from({length:23},(_,i)=>({...base,id:'v1-'+i,intake_item_id:'source-'+i,source_sha256:String(i+1).padStart(64,'0'),format_profile:i<4?gd:i<8?entregar:check}));
 rows.push({...base,id:'v1-extra',intake_item_id:'extra',source_sha256:'f'.repeat(64),candidate_count:1});
 const result=selectSelectiveCohort(rows,['source-14']);
 assert.equal(result.length,12);assert.equal(result[0].intakeItemId,'source-8');
 assert.ok(result.every(x=>x.intakeItemId!=='source-14'&&x.intakeItemId!=='extra'&&x.priority===0));
 const lessCertain=profileTransferFormat([sheet('Check',[['Producto','Descripción','Cantidad'],['A','Part',2]])]);
 assert.deepEqual(selectSelectiveCohort([{...base,format_profile:lessCertain}]),[]);
 assert.deepEqual(result,selectSelectiveCohort([...rows].reverse(),['source-14']));
 assert.throws(()=>selectSelectiveCohort([...rows,rows[0]]),/selective_cohort_invalid/);
});
test('byte-chunk compression reconstructs a single oversized group losslessly, validates whole and per-block hashes including UTF-8',()=>{
 const huge=[group(Array.from({length:1000},(_,i)=>observation({row:i+1,description:'material á 😀 '.repeat(50)})))];
 const raw=Buffer.byteLength(JSON.stringify(huge));
 assert.ok(raw>500000&&raw<1500000);assert.ok(Buffer.byteLength(JSON.stringify(huge[0]))>200000);
 const {chunks,manifest}=encodeSelectiveGroups(huge);
 assert.ok(chunks.length>1);
 assert.equal(manifest.groupCount,1);assert.equal(manifest.observationCount,1000);
 assert.ok(Buffer.byteLength(JSON.stringify(chunks))<=500000);
 assert.deepEqual(decodeSelectiveGroups(chunks,manifest),huge);
 assert.deepEqual(encodeSelectiveGroups(huge),{chunks,manifest});
 const corrupt=structuredClone(chunks);corrupt[0].sha256='0'.repeat(64);
 assert.throws(()=>decodeSelectiveGroups(corrupt,manifest),/selective_groups_invalid/);
 assert.throws(()=>decodeSelectiveGroups([...chunks].reverse(),manifest),/selective_groups_invalid/);
 assert.throws(()=>decodeSelectiveGroups(chunks,{...manifest,observationCount:99}),/selective_groups_invalid/);
 assert.throws(()=>encodeSelectiveGroups([group([observation({description:'x'.repeat(1500001)})])]),/selective_groups_raw_limit/);
 const highEntropy=Array.from({length:18000},(_,i)=>createHash('sha256').update(String(i)).digest('hex')).join('');
 assert.throws(()=>encodeSelectiveGroups([group([observation({description:highEntropy})])]),/selective_groups_encoded_limit/);
 const empty=encodeSelectiveGroups([]);assert.deepEqual(decodeSelectiveGroups(empty.chunks,empty.manifest),[]);
});
test('explicit UTC window and exact deployed SHA fail closed',()=>{
 assert.equal(checkSelectiveAdmission(stage,deploymentSha,timestamp),admission);
 assert.throws(()=>checkSelectiveAdmission(stage,'c'.repeat(40),timestamp),/selective_deployment_unverified/);
 assert.throws(()=>checkSelectiveAdmission(stage,deploymentSha,timestamp-120000),/selective_window_closed/);
 assert.throws(()=>checkSelectiveAdmission(stage,deploymentSha,Date.parse(admission.windowEnd)),/selective_window_closed/);
 assert.throws(()=>checkSelectiveAdmission({...stage,format_profile:{selectiveAdmission:{...admission,windowEnd:'2026-01-01T01:01:00Z'}}},deploymentSha,timestamp),/selective_window_closed/);
});
function harness({pending=[],priorV2=0,baseline=base,badHash=false}={}){
 const calls=[];let downloads=0,processedStages=[];
 const bytes=Buffer.from('synthetic byte source');const digest=createHash('sha256').update(bytes).digest('hex');
 const db={from(table){
  const c={table,filters:[],mode:'read',data:null};calls.push(c);
  const chain={
   select(_columns,opts){if(opts?.head)c.mode='count';return this;},eq(k,v){c.filters.push([k,v]);return this;},in(k,v){c.filters.push([k,v]);return this;},
   lt(k,v){c.filters.push([k,v]);return this;},ilike(){return this;},or(){return this;},order(){return this;},limit(){return this;},
   update(data){c.mode='write';c.data=data;return this;},
   async maybeSingle(){
    if(c.mode==='write')return {data:{id:'new',...c.data},error:null};
    if(table==='document_intake_items')return {data:{id:'source',sha256:badHash?'d'.repeat(64):digest,file_size_bytes:bytes.length,storage_bucket:'document-intake',storage_path:'synthetic.xlsx',original_name:'synthetic.xlsx'},error:null};
    if(c.filters.some(([k,v])=>k==='parser_version'&&v==='transfer-review-v1'))return {data:baseline,error:null};
    throw new Error('unexpected maybeSingle');
   },
   then(resolve){
    if(table==='bodega_transfer_review_catalog_service_v1')return Promise.resolve({data:[{id:'p',normalized_sku:'A',unit:'Unidad'}],count:1,error:null}).then(resolve);
    if(table==='warehouses')return Promise.resolve({data:[],count:0,error:null}).then(resolve);
    if(c.mode==='count')return Promise.resolve({count:c.filters.some(([k,v])=>k==='parser_version'&&v==='transfer-review-v2')?priorV2:pending.length,error:null}).then(resolve);
    return Promise.resolve({data:pending,count:pending.length,error:null}).then(resolve);
   },
  };return chain;
 },storage:{from(bucket){assert.equal(bucket,'document-intake');return {async download(){downloads++;return {data:new Blob([bytes]),error:null};}};}}};
 return {db,calls,digest,downloads:()=>downloads,processedStages};
}
test('selective source verifies predecessor, absence of ANY V2, source hash and same profile; no nonselected sheet parsed',async()=>{
 const h=harness();const b={...stage,source_sha256:h.digest,format_profile:{selectiveAdmission:{...admission,sourceSha256:h.digest}}};
 const readSheets=async()=>({sheets,sheetCount:sheets.length});
 const result=await processSelectiveV2(h.db,b,{readSheets,now:()=>timestamp,deploymentSha});
 assert.equal(h.downloads(),1);assert.equal(result.candidate_count,1);
 const comp=result.format_profile.selectiveComparison;assert.equal(comp.observationCount,2);assert.equal(comp.baselineCandidateCount,0);assert.equal(comp.stockChanged,false);
 assert.deepEqual(decodeSelectiveGroups(result.rows,comp.manifest)[0].observations.map(r=>r.sheetOrdinal),[1,2]);
 const prior=harness({priorV2:1});await assert.rejects(processSelectiveV2(prior.db,b,{readSheets,now:()=>timestamp,deploymentSha}),/selective_prior_v2/);assert.equal(prior.downloads(),0);
 const mismatch=harness();await assert.rejects(processSelectiveV2(mismatch.db,b,{readSheets:async()=>({sheets:[sheets[1]],sheetCount:1}),now:()=>timestamp,deploymentSha}),/selective_profile_mismatch/);
 const wrong=harness({badHash:true});await assert.rejects(processSelectiveV2(wrong.db,b,{readSheets,now:()=>timestamp,deploymentSha}),/source_unverified/);assert.equal(wrong.downloads(),0);
});
test('runner admits at most twelve and reads only two by stable priority; expired/changed deployment performs no writes',async()=>{
 const stages=[{...stage,id:'gd',source_sha256:'3'.repeat(64),format_profile:{selectiveAdmission:{...admission,priority:2,sourceSha256:'3'.repeat(64)}}},
  {...stage,id:'check-b',source_sha256:'2'.repeat(64),format_profile:{selectiveAdmission:{...admission,priority:0,sourceSha256:'2'.repeat(64)}}},
  {...stage,id:'check-a',source_sha256:'1'.repeat(64),format_profile:{selectiveAdmission:{...admission,priority:0,sourceSha256:'1'.repeat(64)}}}];
 const h=harness({pending:stages}),seen=[];
 const encoded=encodeSelectiveGroups([group([observation()])]);
 const result=await runTransferV2Selective(h.db,timestamp,{now:()=>timestamp,deploymentSha,processDocument:async(_db,s)=>{seen.push(s.id);return {status:'review_required',candidate_count:1,review_count:1,rows:encoded.chunks,format_profile:{selectiveComparison:{baselineReceiptId:'v1',signatureSha256:selected.signatureSha256,manifest:encoded.manifest,stockChanged:false,movementCount:0}}};}});
 assert.deepEqual(result,{processed:2,failed:0,error:null});assert.deepEqual(seen,['check-a','check-b']);
 assert.ok(h.calls.filter(x=>x.mode==='write').every(x=>x.filters.some(([k,v])=>k==='parser_version'&&v===SELECTIVE_VERSION)));
 const over=harness({pending:Array(13).fill(stage)});
 assert.equal((await runTransferV2Selective(over.db,timestamp,{now:()=>timestamp,deploymentSha})).error,'selective_sample_limit');
 const closed=harness({pending:[stage]});assert.equal((await runTransferV2Selective(closed.db,timestamp+3600000,{now:()=>timestamp+3600000,deploymentSha})).error,'selective_window_closed');
 assert.equal(closed.calls.filter(x=>x.mode==='write').length,0);
 const wrong=harness({pending:[stage]});assert.equal((await runTransferV2Selective(wrong.db,timestamp,{now:()=>timestamp,deploymentSha:'c'.repeat(40)})).error,'selective_deployment_unverified');
 assert.equal(wrong.calls.filter(x=>x.mode==='write').length,0);
});
