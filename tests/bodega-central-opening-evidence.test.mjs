import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {summarizeCentralHistoricalEvidence,readCentralHistoricalEvidence} from '../lib/bodega/central-opening-evidence.mjs';
import {createRecoveryReceipt,RECOVERY_VERSION} from '../lib/bodega/historical-transfer-recovery.mjs';
import {encodeSelectiveGroups,SELECTIVE_VERSION} from '../lib/bodega/historical-transfer-selective.mjs';
const V1='transfer-review-v1',V2='transfer-review-v2';
const materials=[
 {canonical_product_id:'a',sku:'A',description:'Synthetic A',family:'epp'},
 {canonical_product_id:'b',sku:'B',description:'Synthetic B',family:'filtro'},
 {canonical_product_id:'c',sku:'C',description:'Synthetic C',family:'repuesto'},
 {canonical_product_id:'d',sku:'D',description:'Synthetic D',family:'sondaje'},
];
const originals=['first','second','third','fourth'].map((id,i)=>({id,sha256:String(i+1).repeat(64),original_name:'synthetic-'+id+'.xlsx'}));
const candidate=(id,reasons=['date_missing','reference_missing','origin_not_matched','destination_not_matched','unit_missing'])=>({canonicalProductId:id,sku:id,reasons,quantity:9});
const v1=(id,original,rows,status='review_required',error=null)=>({id,intake_item_id:original.id,source_sha256:original.sha256,parser_version:V1,status,candidate_count:rows.length,error_code:error,rows});
const baseline=v1('v1-first',originals[0],[candidate('a'),candidate('a'),candidate('c',['sku_formula']),candidate('d',['hidden_source'])]);
const empty=v1('v1-second',originals[1],[]);
const failed={...v1('v1-third',originals[2],[],'failed','review_payload_limit'),candidate_count:null};
const pending={...v1('v1-fourth',originals[3],[],'pending'),candidate_count:null};
const group=(id,rows)=>({canonicalProductId:id,observations:rows,observationCount:rows.length,status:'review_required',approvedQuantity:null});
const v2=(id,base,rows)=>({id,intake_item_id:base.intake_item_id,source_sha256:base.source_sha256,parser_version:V2,status:'review_required',candidate_count:rows.length,error_code:null,rows,
 format_profile:{v2Comparison:{version:V2,baselineReceiptId:base.id,baselineCandidateCount:base.candidate_count,reviewGroupCount:rows.length,observationCount:rows.reduce((n,r)=>n+r.observations.length,0),movementCount:0,stockChanged:false}}});
const v2first=v2('v2-first',baseline,[group('a',[candidate('a'),candidate('a')])]);
const v2second=v2('v2-second',empty,[group('b',[candidate('b')])]);
const receipts=[baseline,empty,failed,pending,v2first,v2second];
test('crosswalk deduplicates original across V1/V2 and repeated rows, matches exact canonical ID only, not stock',()=>{
 const out=summarizeCentralHistoricalEvidence(materials,originals,receipts,{canInspect:true});
 assert.deepEqual([out.total,out.linked,out.unlinked],[4,2,2]);
 assert.deepEqual(out.families.map(r=>[r.family,r.linked]),[['epp',1],['repuesto',0],['sondaje',0],['filtro',1]]);
 assert.equal(out.materials[0].sourceDocumentCount,1);
 assert.deepEqual(out.materials[0].sources[0].versions,[V1,V2]);
 assert.equal(out.materials[1].sourceDocumentCount,1);assert.equal(out.materials[2].sourceDocumentCount,0);assert.equal(out.materials[3].sourceDocumentCount,0);
 assert.deepEqual(out.coverage,{originals:4,readable:2,withCandidateRows:2,failedReceipts:1,pendingReceipts:1});
 assert.equal(out.stockChanged,false);assert.equal(out.approvedMovementCount,0);
 assert.doesNotMatch(JSON.stringify(out),/"quantity"|source_sha256|rawQuantity/);
});
test('non-administrator gets only aggregate evidence; no source name or canonical-product links',()=>{
 const out=summarizeCentralHistoricalEvidence(materials,originals,receipts);
 assert.equal(out.canInspect,false);assert.deepEqual(out.materials,[]);assert.equal(out.linked,2);
 assert.doesNotMatch(JSON.stringify(out),/synthetic-|canonical_product_id|receiptIds/);
});
test('crosswalk validates recovery source and digest, preserves bounded recovery and failed baseline',()=>{
 const rows=Array.from({length:1000},(_,i)=>({...candidate('c'),row:i+2,description:'synthetic material '.repeat(40)}));
 const result={status:'review_required',rows,candidate_count:rows.length,review_count:rows.length,warnings:['candidate_limit_exceeded']};
 const recovered={id:'recovery-third',intake_item_id:failed.intake_item_id,source_sha256:failed.source_sha256,parser_version:RECOVERY_VERSION,...createRecoveryReceipt(result,failed.id)};
 const out=summarizeCentralHistoricalEvidence(materials,originals,[...receipts,recovered],{canInspect:true});
 assert.equal(out.linked,3);assert.equal(out.coverage.failedReceipts,1);
 assert.deepEqual(out.materials[2].sources[0].versions,[RECOVERY_VERSION]);
 const bad=structuredClone(recovered);bad.format_profile.recovery.sha256='a'.repeat(64);
 assert.throws(()=>summarizeCentralHistoricalEvidence(materials,originals,[...receipts,bad]));
});
test('source hash, version baseline, payload, duplicate identity and ambiguous group fail closed',()=>{
 for(const bad of [
  {...baseline,source_sha256:'f'.repeat(64)},
  {...baseline,candidate_count:7},
  {...v2first,format_profile:{v2Comparison:{...v2first.format_profile.v2Comparison,baselineReceiptId:'wrong'}}},
  {...v2first,rows:[{...v2first.rows[0],approvedQuantity:1}]},
  {...v2first,id:'duplicate'},
 ]){
  const existing=bad.id==='duplicate'?receipts:receipts.filter(r=>r.id!==bad.id);
  assert.throws(()=>summarizeCentralHistoricalEvidence(materials,originals,[...existing,bad]));
 }
 assert.throws(()=>summarizeCentralHistoricalEvidence([...materials,materials[0]],originals,receipts));
 const noTrust=v2('v2-first',baseline,[group('b',[candidate('a')])]);
 const out=summarizeCentralHistoricalEvidence(materials,originals,receipts.filter(r=>r.id!=='v2-first').concat(noTrust),{canInspect:true});
 assert.equal(out.materials[1].sourceDocumentCount,1);
});

function harness({partial=false}={}){
 const calls=[];
 const db={from(table){
  const c={table,filters:{},ids:null,fields:''};calls.push(c);
  const chain={select(fields){c.fields=fields;return this;},eq(k,v){c.filters[k]=v;return this;},in(k,v){c.filters[k]=v;if(k==='id')c.ids=v;return this;},ilike(k,v){c.filters[k]=v;return this;},order(){return this;},limit(){return this;},
   async maybeSingle(){return {data:{warehouse_id:'central'},error:null};},
   then(resolve){
    let data=table==='document_intake_items'?originals:table==='bodega_central_opening_priority_service_v1'?materials:
     c.ids?receipts.filter(r=>c.ids.includes(r.id)):receipts.map(({rows:_rows,format_profile:_profile,...r})=>r);
    return Promise.resolve({data,count:data.length+(partial&&c.ids?1:0),error:null}).then(resolve);
   }};
  return chain;
 }};
 return {db,calls};
}
test('bounded reader loads only successful nonempty V1, V2/recovery, org and warehouse scoped; no source downloads',async()=>{
 const h=harness();const out=await readCentralHistoricalEvidence(h.db,'org',{canInspect:false});
 assert.equal(out.linked,2);assert.ok(h.calls.every(c=>c.filters.organization_id==='org'));
 assert.equal(h.calls.find(c=>c.table==='bodega_central_opening_priority_service_v1').filters.warehouse_id,'central');
 const payloadCalls=h.calls.filter(c=>c.ids);
 assert.deepEqual(payloadCalls.flatMap(c=>c.ids).sort(),['v1-first','v2-first','v2-second']);
 assert.ok(payloadCalls.every(c=>c.ids.length<=4&&typeof c.filters.parser_version==='string'));
 assert.equal(h.calls.find(c=>c.table==='document_intake_items').filters.storage_bucket,'document-intake');
 await assert.rejects(readCentralHistoricalEvidence(harness({partial:true}).db,'org'),/evidence_unverified/);
});

test('real API entry enforces organization and admin-only details before bounded reads, no-store output',async()=>{
 const source=readFileSync('app/api/bodega/central-opening-evidence/route.ts','utf8');
 let calls=0;const module={exports:{}};
 const build=(moduleAllowed=true,sameOrg=true,admin=false)=>{
  const h=harness();const modules={
   'next/server':{NextResponse:{json(body,opts={}){return {body,status:opts.status??200,headers:opts.headers};}}},
   '@/lib/api/module-access':{MODULE_KEYS:{BODEGA_INVENTARIO:'bodega'},requireModuleAccess:async()=>moduleAllowed?{authorized:true,organizationId:'org',user:{id:'user'}}:{authorized:false,response:{status:401}}},
   '@/lib/api/organization-context':{getOrganizationContext:async()=>({ok:true,organizationId:sameOrg?'org':'other',userId:'user',supabase:h.db})},
   '@/lib/api/guard':{requireAdmin:async()=>({authorized:admin,organizationId:'org'})},
   '@/lib/bodega/central-opening-evidence.mjs':{readCentralHistoricalEvidence:async(...args)=>{calls++;return readCentralHistoricalEvidence(...args);}},
  };
  runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:module.exports,module,require:key=>modules[key]});
  return module.exports.GET;
 };
 assert.equal((await build(false)({})).status,401);assert.equal((await build(true,false)({})).status,403);assert.equal(calls,0);
 let response=await build(true,true,false)({});assert.equal(response.status,200);assert.equal(response.headers['Cache-Control'],'private, no-store');assert.equal(response.body.materials.length,0);
 response=await build(true,true,true)({});assert.equal(response.body.materials.length,4);assert.equal(response.body.materials[0].sourceDocumentCount,1);
 assert.doesNotMatch(source,/\.(insert|update|upsert|delete)\(/);
});

test('selective compressed receipt links one distinct original, preserves existing aggregates and rejects V2 predecessor',()=>{
 const zero=v1('v1-fourth',originals[3],[]);
 const row={...candidate('d'),role:'check',kind:'verification_list',state:'review_required'};
 const groups=[group('d',[row,row])];
 const {chunks,manifest}=encodeSelectiveGroups(groups);
 const selected={id:'selective-fourth',intake_item_id:zero.intake_item_id,source_sha256:zero.source_sha256,parser_version:SELECTIVE_VERSION,status:'review_required',candidate_count:1,rows:chunks,error_code:null,
  format_profile:{selectiveComparison:{version:SELECTIVE_VERSION,baselineReceiptId:zero.id,baselineCandidateCount:0,signatureSha256:'f'.repeat(64),reviewGroupCount:1,observationCount:2,movementCount:0,stockChanged:false,manifest}}};
 const basis=receipts.filter(r=>r.id!==pending.id).concat(zero,selected);
 const out=summarizeCentralHistoricalEvidence(materials,originals,basis,{canInspect:true});
 assert.equal(out.linked,3);assert.equal(out.coverage.originals,4);assert.equal(out.coverage.readable,3);
 assert.deepEqual(out.coverage.selective,{admitted:1,reviewRequired:1,failed:0,pending:0,groups:1,observations:2});
 assert.equal(out.materials[3].sourceDocumentCount,1);
 assert.deepEqual(out.materials[3].sources[0].versions,[SELECTIVE_VERSION]);
 assert.doesNotMatch(JSON.stringify(out),/"quantity"|gzip\+base64|source_sha256|rawQuantity/);
 const nonAdmin=summarizeCentralHistoricalEvidence(materials,originals,basis);
 assert.deepEqual(nonAdmin.materials,[]);assert.doesNotMatch(JSON.stringify(nonAdmin),/synthetic-|receiptIds|canonical_product_id/);
 assert.throws(()=>summarizeCentralHistoricalEvidence(materials,originals,basis.concat(v2('v2-fourth',zero,[group('d',[candidate('d')])]))));
 const bad=structuredClone(selected);bad.format_profile.selectiveComparison.manifest.sha256='0'.repeat(64);
 assert.throws(()=>summarizeCentralHistoricalEvidence(materials,originals,basis.filter(r=>r.id!==selected.id).concat(bad)));
});
