// Documentary links are candidate evidence, not movements, counts or available stock.
// Use only already-persisted, source-matched receipts. No original files are opened here.
import {PARSER_VERSION} from './historical-transfer-review.mjs';
import {TRANSFER_REVIEW_V2} from './historical-transfer-review-v2.mjs';
import {RECOVERY_VERSION,decodeRecoveryRows} from './historical-transfer-recovery.mjs';
import {SELECTIVE_VERSION,decodeSelectiveGroups} from './historical-transfer-selective.mjs';

const VERSIONS=[PARSER_VERSION,TRANSFER_REVIEW_V2,RECOVERY_VERSION,SELECTIVE_VERSION];
const FAMILIES=['epp','repuesto','sondaje','filtro'];
const TABLE='bodega_transfer_document_review_stage';
const MAX_PRIORITY=200,MAX_ORIGINALS=350,MAX_RECEIPTS=400,MAX_PAYLOAD_RECEIPTS=96,MAX_TOTAL_BYTES=18*1024*1024;
const validId=v=>typeof v==='string'&&v.length>0;
const validHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const reject=()=>{throw new Error('central_document_evidence_unverified');};
const knownStatuses=new Set(['review_required','classified','failed','pending','processing']);
const successful=r=>r.status==='review_required'||r.status==='classified';
const identityRejected=new Set(['sku_formula','hidden_source','sku_source_not_verified','sku_missing','sku_not_uniquely_matched','product_label_not_verified_as_sku']);
const exactIdentity=row=>row&&validId(row.canonicalProductId)&&typeof row.sku==='string'&&row.sku.trim().length>0&&Array.isArray(row.reasons)&&!row.reasons.some(reason=>identityRejected.has(reason));

function uniqueIndex(rows,key){
 const out=new Map();
 for(const row of rows){if(out.has(row[key])||!validId(row[key]))reject();out.set(row[key],row);}
 return out;
}

export function summarizeCentralHistoricalEvidence(priority,originals,receipts,{canInspect=false}={}){
 if(!Array.isArray(priority)||priority.length>MAX_PRIORITY||!Array.isArray(originals)||originals.length>MAX_ORIGINALS||
  !Array.isArray(receipts)||receipts.length>MAX_RECEIPTS)reject();
 const originalById=uniqueIndex(originals,'id'), receiptById=uniqueIndex(receipts,'id');
 const materialById=uniqueIndex(priority,'canonical_product_id');
 if(priority.some(row=>!FAMILIES.includes(row.family)||typeof row.sku!=='string')||
  originals.some(row=>!validHash(row.sha256)||typeof row.original_name!=='string'))reject();
 const sourceVersion=new Map(),links=new Map(priority.map(row=>[row.canonical_product_id,new Map()]));
 const assessed=new Set(),withRows=new Set(),sourceHashes=new Set(originals.map(row=>row.sha256));
 for(const receipt of receiptById.values()){
  const original=originalById.get(receipt.intake_item_id);
  if(!original||receipt.source_sha256!==original.sha256||!VERSIONS.includes(receipt.parser_version)||!knownStatuses.has(receipt.status))reject();
  const key=receipt.intake_item_id+'|'+receipt.parser_version;
  if(sourceVersion.has(key))reject();
  sourceVersion.set(key,receipt);
 }
 function addLink(canonicalId,receipt,original){
  const bySource=links.get(canonicalId);
  if(!bySource)return;
  const source=bySource.get(original.sha256)??{name:original.original_name,versions:new Set(),receiptIds:new Set()};
  source.versions.add(receipt.parser_version);source.receiptIds.add(receipt.id);
  bySource.set(original.sha256,source);
 }
 for(const receipt of receipts){
  if(!successful(receipt))continue;
  if(!Number.isInteger(receipt.candidate_count)||receipt.candidate_count<0||receipt.candidate_count>1000)reject();
  const original=originalById.get(receipt.intake_item_id);
  const version=receipt.parser_version;
  if(version!==PARSER_VERSION&&receipt.status!=='review_required')reject();
  if(version===PARSER_VERSION&&receipt.candidate_count===0){
   // A terminal V1 receipt explicitly recorded zero candidates; never treat it as a stock zero.
   assessed.add(original.sha256);continue;
  }
  let rows=receipt.rows;
  const baseline=sourceVersion.get(receipt.intake_item_id+'|'+PARSER_VERSION);
  if(version===RECOVERY_VERSION){
   const manifest=receipt.format_profile?.recovery;
   if(!baseline||baseline.status!=='failed'||baseline.error_code!=='review_payload_limit'||
    manifest?.baselineReceiptId!==baseline.id||manifest?.baselineError!=='review_payload_limit'||
    manifest?.stockChanged!==false||manifest?.movementCount!==0)reject();
   rows=decodeRecoveryRows(rows,manifest);
  }else if(version===SELECTIVE_VERSION){
   const comparison=receipt.format_profile?.selectiveComparison;
   if(!baseline||baseline.status!=='review_required'||baseline.candidate_count!==0||sourceVersion.has(receipt.intake_item_id+'|'+TRANSFER_REVIEW_V2)||
    comparison?.version!==SELECTIVE_VERSION||comparison?.baselineReceiptId!==baseline.id||comparison?.baselineCandidateCount!==0||
    !validHash(comparison?.signatureSha256)||comparison?.reviewGroupCount!==receipt.candidate_count||
    comparison?.movementCount!==0||comparison?.stockChanged!==false||comparison?.manifest?.observationCount!==comparison?.observationCount)reject();
   rows=decodeSelectiveGroups(rows,comparison.manifest);
  }else if(version===TRANSFER_REVIEW_V2){
   const comparison=receipt.format_profile?.v2Comparison;
   if(!baseline||baseline.status!=='review_required'||comparison?.version!==TRANSFER_REVIEW_V2||
    comparison?.baselineReceiptId!==baseline.id||comparison?.baselineCandidateCount!==baseline.candidate_count||
    comparison?.reviewGroupCount!==receipt.candidate_count||comparison?.movementCount!==0||comparison?.stockChanged!==false)reject();
  }
  if(!Array.isArray(rows)||rows.length!==receipt.candidate_count)reject();
  assessed.add(original.sha256);if(rows.length)withRows.add(original.sha256);
  if(version===TRANSFER_REVIEW_V2||version===SELECTIVE_VERSION){
   let observationCount=0;
   for(const group of rows){
    if(!group||!Array.isArray(group.observations)||group.observations.length<1||
     group.observationCount!==group.observations.length||group.approvedQuantity!==null||group.status!=='review_required')reject();
    observationCount+=group.observations.length;
    if(observationCount>1000)reject();
    // Confirm a literal identity in at least one observation; never infer from the group label.
    if(materialById.has(group.canonicalProductId)&&group.observations.some(row=>exactIdentity(row)&&row.canonicalProductId===group.canonicalProductId))
     addLink(group.canonicalProductId,receipt,original);
   }
   const comparison=version===SELECTIVE_VERSION?receipt.format_profile.selectiveComparison:receipt.format_profile.v2Comparison;
   if(observationCount!==comparison.observationCount)reject();
  }else{
   for(const row of rows)if(exactIdentity(row))addLink(row.canonicalProductId,receipt,original);
  }
 }
 const materials=priority.map(row=>{
  const sources=[...links.get(row.canonical_product_id).values()].map(doc=>({
   name:doc.name,versions:[...doc.versions].sort(),receiptIds:[...doc.receiptIds].sort(),
  })).sort((a,b)=>a.name.localeCompare(b.name,'es'));
  return {canonical_product_id:row.canonical_product_id,sku:row.sku,description:row.description??null,family:row.family,sourceDocumentCount:sources.length,sources};
 });
 const familyCounts=FAMILIES.map(family=>{
  const items=materials.filter(row=>row.family===family);
  const linked=items.filter(row=>row.sourceDocumentCount>0).length;
  return {family,total:items.length,linked,unlinked:items.length-linked};
 });
 const linked=materials.filter(row=>row.sourceDocumentCount>0).length;
 const selectiveReceipts=receipts.filter(row=>row.parser_version===SELECTIVE_VERSION);
 if(selectiveReceipts.length>12)reject();
 const selective=selectiveReceipts.length?{admitted:selectiveReceipts.length,reviewRequired:selectiveReceipts.filter(successful).length,failed:selectiveReceipts.filter(row=>row.status==='failed').length,pending:selectiveReceipts.filter(row=>row.status==='pending'||row.status==='processing').length,groups:selectiveReceipts.filter(successful).reduce((n,row)=>n+row.candidate_count,0),observations:selectiveReceipts.filter(successful).reduce((n,row)=>n+row.format_profile.selectiveComparison.observationCount,0)}:undefined;
 return {total:materials.length,linked,unlinked:materials.length-linked,families:familyCounts,
  coverage:{originals:sourceHashes.size,readable:assessed.size,withCandidateRows:withRows.size,
   failedReceipts:receipts.filter(row=>row.status==='failed').length,
   pendingReceipts:receipts.filter(row=>row.status==='pending'||row.status==='processing').length,...(selective?{selective}:{})},
  // Documentary names and receipt links are available solely with the existing administrator permission.
  canInspect,materials:canInspect?materials:[],readOnly:true,stockChanged:false,approvedMovementCount:0};
}

function complete(result,cap){
 if(result.error||!Number.isInteger(result.count)||result.count<0||result.count>cap||
  !Array.isArray(result.data)||result.data.length!==result.count)reject();
 return result.data;
}

export async function readCentralHistoricalEvidence(db,org,{canInspect=false}={}){
 if(!validId(org))reject();
 const warehouse=await db.from('bodega_central_stock_canonicalization_summary_v1')
  .select('warehouse_id').eq('organization_id',org).maybeSingle();
 if(warehouse.error||!validId(warehouse.data?.warehouse_id))reject();
 const [p,o,s]=await Promise.all([
  db.from('bodega_central_opening_priority_service_v1').select('canonical_product_id,sku,description,family',{count:'exact'}).eq('organization_id',org)
   .eq('warehouse_id',warehouse.data.warehouse_id).order('family').order('sku').order('canonical_product_id').limit(MAX_PRIORITY),
  db.from('document_intake_items').select('id,sha256,original_name',{count:'exact'}).eq('organization_id',org)
   .eq('source','windows_server').eq('area','bodega').ilike('source_path','%traslados de stgo%')
   .eq('storage_bucket','document-intake').ilike('original_name','%.xlsx').order('id').limit(MAX_ORIGINALS),
  db.from(TABLE).select('id,intake_item_id,source_sha256,parser_version,status,candidate_count,error_code',{count:'exact'})
   .eq('organization_id',org).in('parser_version',VERSIONS).order('id').limit(MAX_RECEIPTS),
 ]);
 const priority=complete(p,MAX_PRIORITY),originals=complete(o,MAX_ORIGINALS),stage=complete(s,MAX_RECEIPTS);
 const wanted=stage.filter(row=>successful(row)&&(row.parser_version!==PARSER_VERSION||row.candidate_count!==0));
 if(wanted.length>MAX_PAYLOAD_RECEIPTS)reject();
 // Only read rows from the currently successful receipts, in bounded batches;
 // no original XLSX downloads, Laudus calls, or writes.
 const metadata=uniqueIndex(stage,'id');
 const pieces=[];
 for(const version of VERSIONS){
  const rows=wanted.filter(row=>row.parser_version===version);
  for(let i=0;i<rows.length;i+=4)pieces.push({version,ids:rows.slice(i,i+4).map(row=>row.id)});
 }
 const enriched=new Map();let bytes=0;
 for(let offset=0;offset<pieces.length;offset+=3){
  const results=await Promise.all(pieces.slice(offset,offset+3).map(async ({version,ids})=>{
   const fields='id,intake_item_id,source_sha256,parser_version,status,candidate_count,error_code,rows'+(version===PARSER_VERSION?'':',format_profile');
   return {ids,rows:complete(await db.from(TABLE).select(fields,{count:'exact'}).eq('organization_id',org).eq('parser_version',version).in('id',ids),ids.length)};
  }));
  for(const result of results){
   if(result.rows.length!==result.ids.length)reject();
   for(const row of result.rows){
    const prior=metadata.get(row.id);
    if(!result.ids.includes(row.id)||!prior||enriched.has(row.id)||
     ['intake_item_id','source_sha256','parser_version','status','candidate_count','error_code'].some(key=>row[key]!==prior[key]))reject();
    bytes+=Buffer.byteLength(JSON.stringify(row),'utf8');
    if(bytes>MAX_TOTAL_BYTES||Buffer.byteLength(JSON.stringify(row.rows),'utf8')>500000)reject();
    enriched.set(row.id,row);
   }
  }
 }
 if(enriched.size!==wanted.length)reject();
 return summarizeCentralHistoricalEvidence(priority,originals,stage.map(row=>enriched.get(row.id)??row),{canInspect});
}
