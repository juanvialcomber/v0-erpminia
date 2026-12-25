import {createHash,randomUUID} from 'node:crypto';
import {PARSER_VERSION,normalizeSku} from './historical-transfer-review.mjs';
import {TRANSFER_REVIEW_V2,parseTransferEvidenceV2} from './historical-transfer-review-v2.mjs';
import {profileTransferFormat} from './historical-transfer-format.mjs';

const TABLE='bodega_transfer_document_review_stage';
const MAX_SAMPLE=6;
const MAX_PER_CUT=2;
const MAX_FILE_BYTES=8*1024*1024;
const knownErrors=new Set(['v1_receipt_unverified','source_unverified','download_failed','hash_or_size_mismatch','invalid_xlsx_zip','unsupported_zip','zip_limits_exceeded','invalid_zip_directory','zip_expansion_limit','catalog_incomplete','warehouse_incomplete','review_payload_limit']);

export async function readVerifiedTransferV2(db,stage,{readSheets=async bytes=>(await import('./historical-transfer-xlsx.mjs')).readHistoricalTransferSheets(bytes),beforeDownload=()=>{},selectSheets=()=>null}={}){
 const org=stage.organization_id;
 const doc=await db.from('document_intake_items').select('id,sha256,file_size_bytes,storage_bucket,storage_path,original_name')
  .eq('organization_id',org).eq('id',stage.intake_item_id).eq('source','windows_server').eq('area','bodega').ilike('source_path','%traslados de stgo%').maybeSingle();
 if(doc.error||!doc.data||doc.data.sha256!==stage.source_sha256||doc.data.storage_bucket!=='document-intake'||
  typeof doc.data.original_name!=='string'||!doc.data.original_name.toLowerCase().endsWith('.xlsx')||!Number.isSafeInteger(Number(doc.data.file_size_bytes))||Number(doc.data.file_size_bytes)<=0||Number(doc.data.file_size_bytes)>MAX_FILE_BYTES)throw new Error('source_unverified');
 beforeDownload();
 const downloaded=await db.storage.from('document-intake').download(doc.data.storage_path);
 if(downloaded.error||!downloaded.data)throw new Error('download_failed');
 const bytes=Buffer.from(await downloaded.data.arrayBuffer());
 if(bytes.length!==Number(doc.data.file_size_bytes)||bytes.length>MAX_FILE_BYTES||createHash('sha256').update(bytes).digest('hex')!==stage.source_sha256)throw new Error('hash_or_size_mismatch');
 const {sheets,sheetCount}=await readSheets(bytes);
 const allowedSheetOrdinals=selectSheets({sheets,sheetCount});
 const options={allowedSheetOrdinals};
 // The first in-memory pass locates only V2's observed identities; one verified download.
 const observed=parseTransferEvidenceV2(sheets,doc.data.original_name,[],[],options);
 const skus=[...new Set(observed.groups.flatMap(g=>g.observations.map(row=>normalizeSku(row.observedProduct))).filter(Boolean))];
 const catalog=[];
 for(let i=0;i<skus.length;i+=80){
  const c=await db.from('bodega_transfer_review_catalog_service_v1').select('id,normalized_sku,unit',{count:'exact'}).eq('organization_id',org).in('normalized_sku',skus.slice(i,i+80));
  if(c.error||c.count===null||!Array.isArray(c.data)||c.count!==c.data.length)throw new Error('catalog_incomplete');
  catalog.push(...c.data);
 }
 const warehouse=await db.from('warehouses').select('id,code,name',{count:'exact'}).eq('organization_id',org).eq('status','active');
 if(warehouse.error||warehouse.count===null||!Array.isArray(warehouse.data)||warehouse.data.length!==warehouse.count)throw new Error('warehouse_incomplete');
 const result=parseTransferEvidenceV2(sheets,doc.data.original_name,catalog,warehouse.data,options);
 return {sheets,sheetCount,result};
}

export async function processSampleV2(db,stage,{readSheets=async bytes=>(await import('./historical-transfer-xlsx.mjs')).readHistoricalTransferSheets(bytes)}={}){
 const org=stage.organization_id;
 const predecessor=await db.from(TABLE).select('id,candidate_count,status,format_profile')
  .eq('organization_id',org).eq('intake_item_id',stage.intake_item_id).eq('source_sha256',stage.source_sha256)
  .eq('parser_version',PARSER_VERSION).eq('status','review_required').maybeSingle();
 if(predecessor.error||!predecessor.data||predecessor.data.format_profile?.version!=='transfer-format-v1'||!Number.isInteger(predecessor.data.candidate_count)||predecessor.data.candidate_count<0)throw new Error('v1_receipt_unverified');
 const {sheets,sheetCount,result}=await readVerifiedTransferV2(db,stage,{readSheets});
 const warnings=[...new Set([...result.warnings,...(sheetCount>sheets.length?['sheet_limit_exceeded']:[])])];
 if(Buffer.byteLength(JSON.stringify(result.groups),'utf8')>500000)throw new Error('review_payload_limit');
 const format_profile={...profileTransferFormat(sheets),sheetLimitExceeded:sheetCount>sheets.length,
  v2Comparison:{version:TRANSFER_REVIEW_V2,baselineReceiptId:predecessor.data.id,baselineCandidateCount:predecessor.data.candidate_count,
   observationCount:result.observationCount,reviewGroupCount:result.reviewGroupCount,canonicalProductGroupCount:result.canonicalProductGroupCount,
   possibleDuplicateGroupCount:result.possibleDuplicateGroupCount,stockChanged:false,movementCount:0,
   sheetDecisions:result.sheetDecisions.map(({sheetOrdinal,role,kind,review,reason,observationCount})=>({sheetOrdinal,role,kind,review,reason,observationCount}))}};
 if(Buffer.byteLength(JSON.stringify(format_profile),'utf8')>200000)throw new Error('review_payload_limit');
 return {status:'review_required',rows:result.groups,warnings,sheet_count:sheetCount,candidate_count:result.reviewGroupCount,
  review_count:result.reviewGroupCount,format_profile,error_code:null};
}

export async function runTransferV2Sample(db,start,{processDocument=processSampleV2,now=Date.now}={}){
 let processed=0,failed=0;
 const finish=(error=null)=>({processed,failed,error});
 // No V2 work until explicitly admitted; gate a maximum six-source study globally.
 if(now()-start>=70000)return finish();
 const admitted=await db.from(TABLE).select('id',{count:'exact',head:true}).eq('parser_version',TRANSFER_REVIEW_V2);
 if(admitted.error||admitted.count===null)return finish('v2_stage_unavailable');
 if(admitted.count===0)return finish();
 if(admitted.count>MAX_SAMPLE)return finish('v2_sample_limit');
 const expired=await db.from(TABLE).update({status:'failed',lease_token:null,lease_until:null,error_code:'lease_exhausted',processed_at:new Date(now()).toISOString()})
  .eq('parser_version',TRANSFER_REVIEW_V2).eq('status','processing').eq('attempts',2).lt('lease_until',new Date(now()).toISOString());
 if(expired.error)return finish('v2_stage_unavailable');
 for(let i=0;i<MAX_PER_CUT&&now()-start<70000;i++){
  const timestamp=new Date(now()).toISOString();
  const available=await db.from(TABLE).select('id,organization_id,intake_item_id,source_sha256,attempts,status,original_name')
   .eq('parser_version',TRANSFER_REVIEW_V2).lt('attempts',2)
   .or('status.eq.pending,and(status.eq.processing,lease_until.lt.'+timestamp+')').order('created_at').order('id').limit(1).maybeSingle();
  if(available.error)return finish('v2_stage_unavailable');
  if(!available.data)break;
  const stage=available.data,token=randomUUID();
  let claim=db.from(TABLE).update({status:'processing',attempts:stage.attempts+1,lease_token:token,lease_until:new Date(now()+180000).toISOString()})
    .eq('parser_version',TRANSFER_REVIEW_V2).eq('id',stage.id).eq('organization_id',stage.organization_id).eq('status',stage.status).eq('attempts',stage.attempts);
  if(stage.status==='processing')claim=claim.lt('lease_until',timestamp);
  const claimed=await claim.select('id').maybeSingle();
  if(claimed.error)return finish('v2_claim_failed');
  if(!claimed.data)continue;
  let result;
  try {result=await processDocument(db,stage);}
  catch(err){const code=err instanceof Error?err.message:'parse_failed';result={status:code==='download_failed'&&stage.attempts===0?'pending':'failed',error_code:knownErrors.has(code)?code:'parse_failed'};}
  const final=await db.from(TABLE).update({...result,lease_token:null,lease_until:null,processed_at:new Date(now()).toISOString()})
    .eq('parser_version',TRANSFER_REVIEW_V2).eq('organization_id',stage.organization_id).eq('id',stage.id).eq('status','processing').eq('lease_token',token).select('id').maybeSingle();
  if(final.error||!final.data)return finish('v2_receipt_not_saved');
  if(result.status==='review_required')processed++;else failed++;
 }
 return finish();
}
