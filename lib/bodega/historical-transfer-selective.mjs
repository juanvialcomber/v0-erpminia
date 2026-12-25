import {createHash,randomUUID} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {PARSER_VERSION} from './historical-transfer-review.mjs';
import {TRANSFER_REVIEW_V2,selectOperationalProfileSignatures} from './historical-transfer-review-v2.mjs';
import {profileTransferFormat} from './historical-transfer-format.mjs';
import {readVerifiedTransferV2} from './historical-transfer-sample-v2.mjs';

export const SELECTIVE_VERSION='transfer-review-v2-selective-v1';
export const SELECTIVE_MAX=12;
const TABLE='bodega_transfer_document_review_stage', MAX_PER_CUT=2;
const GROUP_RAW_LIMIT=1500000,CHUNK_RAW_BYTES=200000,MAX_CHUNKS=8,GROUP_ENCODED_LIMIT=500000,PROFILE_LIMIT=200000;
const MAX_WINDOW_MS=60*60*1000;
const hash=(bytes)=>createHash('sha256').update(bytes).digest('hex');
const jsonBytes=value=>Buffer.from(JSON.stringify(value),'utf8');
const validHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validDeployment=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const reject=(code='selective_groups_invalid')=>{throw new Error(code);};
const compare=(a,b)=>a<b?-1:a>b?1:0;
const signatureHash=signatures=>hash(jsonBytes(signatures));
// First selective cohort stays within the strongest previously observed signature.
const conservativeCheck=signatures=>signatures.some(s=>s.role==='check'&&s.headerLabel==='producto'&&s.columns.sku===0&&s.columns.description===2&&s.columns.quantity===3);

export function selectSelectiveCohort(receipts,excludedIntakeIds=[]){
 if(!Array.isArray(receipts)||receipts.length>350||!Array.isArray(excludedIntakeIds)||excludedIntakeIds.length>350)reject('selective_cohort_invalid');
 const excluded=new Set(excludedIntakeIds),seenIds=new Set(),seenHashes=new Set(),seenReceipts=new Set(),eligible=[];
 for(const receipt of receipts){
  if(!receipt||typeof receipt.id!=='string'||!receipt.id||typeof receipt.intake_item_id!=='string'||!receipt.intake_item_id||!validHash(receipt.source_sha256)||seenReceipts.has(receipt.id)||seenIds.has(receipt.intake_item_id)||seenHashes.has(receipt.source_sha256))reject('selective_cohort_invalid');
  seenIds.add(receipt.intake_item_id);seenHashes.add(receipt.source_sha256);seenReceipts.add(receipt.id);
  if(excluded.has(receipt.intake_item_id)||receipt.parser_version!==PARSER_VERSION||receipt.status!=='review_required'||receipt.candidate_count!==0)continue;
  const signatures=selectOperationalProfileSignatures(receipt.format_profile);
  if(!conservativeCheck(signatures))continue;
  eligible.push({baselineReceiptId:receipt.id,intakeItemId:receipt.intake_item_id,sourceSha256:receipt.source_sha256,
   priority:signatures[0].priority,signatureSha256:signatureHash(signatures),signatureCount:signatures.length});
 }
 return eligible.sort((a,b)=>a.priority-b.priority||compare(a.sourceSha256,b.sourceSha256)||compare(a.baselineReceiptId,b.baselineReceiptId)).slice(0,SELECTIVE_MAX);
}

function groupStats(groups){
 if(!Array.isArray(groups)||groups.length>1000)reject();
 let observations=0,canonical=0,duplicates=0;
 for(const group of groups){
  if(!group||typeof group!=='object'||group.status!=='review_required'||group.approvedQuantity!==null||!Array.isArray(group.observations)||
   group.observations.length<1||group.observationCount!==group.observations.length)reject();
  observations+=group.observations.length;
  if(observations>1000)reject();
  if(group.canonicalProductId)canonical++;
  if(group.observationCount>1)duplicates++;
  for(const row of group.observations)if(!row||typeof row!=='object'||row.state!=='review_required'||!['check','entregar','gd traslado'].includes(row.role)||
   ({check:'verification_list',entregar:'dispatch_list','gd traslado':'guide_list'})[row.role]!==row.kind||!Array.isArray(row.reasons))reject();
 }
 return {groupCount:groups.length,observationCount:observations,canonicalCount:canonical,duplicateCount:duplicates};
}

export function encodeSelectiveGroups(groups){
 const stats=groupStats(groups),raw=jsonBytes(groups);
 if(raw.length>GROUP_RAW_LIMIT)reject('selective_groups_raw_limit');
 const chunks=[];
 // Byte chunks, not group boundaries: even an unusually large single group is lossless.
 for(let start=0;start<raw.length;start+=CHUNK_RAW_BYTES){
  if(chunks.length>=MAX_CHUNKS)reject('selective_groups_raw_limit');
  const bytes=raw.subarray(start,start+CHUNK_RAW_BYTES);
  chunks.push({ordinal:chunks.length+1,rawBytes:bytes.length,sha256:hash(bytes),encoding:'gzip+base64',data:gzipSync(bytes).toString('base64')});
 }
 const encodedBytes=jsonBytes(chunks).length;
 if(encodedBytes>GROUP_ENCODED_LIMIT)reject('selective_groups_encoded_limit');
 return {chunks,manifest:{version:SELECTIVE_VERSION,encoding:'gzip-byte-chunks-v1',...stats,chunkCount:chunks.length,rawBytes:raw.length,encodedBytes,sha256:hash(raw)}};
}

export function decodeSelectiveGroups(chunks,manifest){
 if(!manifest||manifest.version!==SELECTIVE_VERSION||manifest.encoding!=='gzip-byte-chunks-v1'||!Array.isArray(chunks)||
  !Number.isInteger(manifest.rawBytes)||manifest.rawBytes<2||manifest.rawBytes>GROUP_RAW_LIMIT||
  chunks.length!==manifest.chunkCount||chunks.length!==Math.ceil(manifest.rawBytes/CHUNK_RAW_BYTES)||chunks.length>MAX_CHUNKS||
  !validHash(manifest.sha256)||jsonBytes(chunks).length!==manifest.encodedBytes||manifest.encodedBytes>GROUP_ENCODED_LIMIT)reject();
 const pieces=[];let expanded=0;
 for(const [i,chunk] of chunks.entries()){
  const expected=Math.min(CHUNK_RAW_BYTES,manifest.rawBytes-expanded);
  if(!chunk||chunk.ordinal!==i+1||chunk.encoding!=='gzip+base64'||chunk.rawBytes!==expected||expected<1||
   !validHash(chunk.sha256)||typeof chunk.data!=='string'||!chunk.data.length||chunk.data.length>GROUP_ENCODED_LIMIT||!/^[A-Za-z0-9+/]+={0,2}$/.test(chunk.data))reject();
  const packed=Buffer.from(chunk.data,'base64');if(packed.toString('base64')!==chunk.data)reject();
  let bytes;try{bytes=gunzipSync(packed,{maxOutputLength:CHUNK_RAW_BYTES});}catch{reject();}
  if(bytes.length!==expected||hash(bytes)!==chunk.sha256)reject();
  expanded+=bytes.length;if(expanded>GROUP_RAW_LIMIT)reject();
  pieces.push(bytes);
 }
 const raw=Buffer.concat(pieces);
 if(raw.length!==manifest.rawBytes||hash(raw)!==manifest.sha256)reject();
 let groups;try{groups=JSON.parse(raw.toString('utf8'));}catch{reject();}
 const stats=groupStats(groups);
 if(hash(jsonBytes(groups))!==manifest.sha256||Object.entries(stats).some(([k,v])=>manifest[k]!==v))reject();
 return groups;
}

function parseUtc(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))return NaN;
 const timestamp=Date.parse(value);
 if(!Number.isFinite(timestamp))return NaN;
 const normalized=value.includes('.')?value:value.replace('Z','.000Z');
 return new Date(timestamp).toISOString()===normalized?timestamp:NaN;
}

export function checkSelectiveAdmission(stage,deploymentSha,now){
 const admission=stage.format_profile?.selectiveAdmission;
 if(!admission||admission.version!==SELECTIVE_VERSION||typeof admission.baselineReceiptId!=='string'||!admission.baselineReceiptId||!validHash(admission.signatureSha256)||!Number.isInteger(admission.signatureCount)||admission.signatureCount<1||admission.signatureCount>20||
  !Number.isInteger(admission.priority)||admission.priority<0||admission.priority>2||admission.sourceSha256!==stage.source_sha256||!validHash(stage.source_sha256))reject('selective_admission_invalid');
 if(!validDeployment(deploymentSha)||admission.deploymentSha!==deploymentSha)reject('selective_deployment_unverified');
 const begin=parseUtc(admission.windowStart),end=parseUtc(admission.windowEnd);
 if(!Number.isFinite(begin)||!Number.isFinite(end)||end<=begin||end-begin>MAX_WINDOW_MS||!Number.isFinite(now)||now<begin||now>=end)reject('selective_window_closed');
 return admission;
}

export async function processSelectiveV2(db,stage,{readSheets,now=Date.now,deploymentSha=process.env.VERCEL_GIT_COMMIT_SHA}={}){
 const admission=checkSelectiveAdmission(stage,deploymentSha,now());
 const scope=query=>query.eq('organization_id',stage.organization_id).eq('intake_item_id',stage.intake_item_id).eq('source_sha256',stage.source_sha256);
 const predecessor=await scope(db.from(TABLE).select('id,candidate_count,status,format_profile')).eq('parser_version',PARSER_VERSION).eq('status','review_required').eq('candidate_count',0).maybeSingle();
 if(predecessor.error||predecessor.data?.id!==admission.baselineReceiptId||predecessor.data?.candidate_count!==0||predecessor.data?.status!=='review_required')reject('selective_baseline_unverified');
 const before=selectOperationalProfileSignatures(predecessor.data.format_profile);
 if(!conservativeCheck(before)||before.length!==admission.signatureCount||before[0].priority!==admission.priority||signatureHash(before)!==admission.signatureSha256)reject('selective_profile_mismatch');
 // Reject any existing V2 receipt for this intake, including failed attempts.
 const previous=await db.from(TABLE).select('id',{count:'exact',head:true}).eq('organization_id',stage.organization_id).eq('intake_item_id',stage.intake_item_id).eq('parser_version',TRANSFER_REVIEW_V2);
 if(previous.error||previous.count!==0)reject('selective_prior_v2');
 const {sheets,sheetCount,result}=await readVerifiedTransferV2(db,stage,{
  readSheets,beforeDownload:()=>{checkSelectiveAdmission(stage,deploymentSha,now());},
  selectSheets:({sheets})=>{
   const fresh=selectOperationalProfileSignatures(profileTransferFormat(sheets));
   if(!conservativeCheck(fresh)||fresh.length!==admission.signatureCount||signatureHash(fresh)!==admission.signatureSha256)reject('selective_profile_mismatch');
   return new Set(fresh.map(row=>row.sheetOrdinal));
  },
 });
 const stats=groupStats(result.groups);
 if(stats.observationCount!==result.observationCount||stats.groupCount!==result.reviewGroupCount||
  stats.canonicalCount!==result.canonicalProductGroupCount||stats.duplicateCount!==result.possibleDuplicateGroupCount||
  result.stockChanged!==false||result.movementCount!==0)reject();
 const {chunks,manifest}=encodeSelectiveGroups(result.groups);
 const format_profile={...profileTransferFormat(sheets),sheetLimitExceeded:sheetCount>sheets.length,selectiveAdmission:admission,
  selectiveComparison:{version:SELECTIVE_VERSION,baselineReceiptId:admission.baselineReceiptId,baselineCandidateCount:0,signatureSha256:admission.signatureSha256,
   signatureCount:before.length,priority:admission.priority,reviewGroupCount:stats.groupCount,observationCount:stats.observationCount,
   canonicalProductGroupCount:stats.canonicalCount,possibleDuplicateGroupCount:stats.duplicateCount,movementCount:0,stockChanged:false,manifest,
   sheetDecisions:result.sheetDecisions.map(({sheetOrdinal,role,kind,review,reason,observationCount})=>({sheetOrdinal,role,kind,review,reason,observationCount}))}};
 if(jsonBytes(format_profile).length>PROFILE_LIMIT)reject('selective_profile_limit');
 if(decodeSelectiveGroups(chunks,manifest).length!==stats.groupCount)reject();
 return {status:'review_required',rows:chunks,warnings:[...new Set([...result.warnings,...(sheetCount>sheets.length?['sheet_limit_exceeded']:[])])],
  sheet_count:sheetCount,candidate_count:stats.groupCount,review_count:stats.groupCount,format_profile,error_code:null};
}

const errors=new Set(['selective_admission_invalid','selective_deployment_unverified','selective_window_closed','selective_baseline_unverified','selective_profile_mismatch','selective_prior_v2',
 'selective_groups_invalid','selective_groups_raw_limit','selective_groups_encoded_limit','selective_profile_limit',
 'source_unverified','download_failed','hash_or_size_mismatch','invalid_xlsx_zip','unsupported_zip','zip_limits_exceeded','invalid_zip_directory','zip_expansion_limit','catalog_incomplete','warehouse_incomplete']);

export async function runTransferV2Selective(db,start,{processDocument=processSelectiveV2,now=Date.now,deploymentSha=process.env.VERCEL_GIT_COMMIT_SHA}={}){
 let processed=0,failed=0;
 const finish=(error=null)=>({processed,failed,error});
 if(now()-start>=70000)return finish();
 const admitted=await db.from(TABLE).select('id',{count:'exact',head:true}).eq('parser_version',SELECTIVE_VERSION);
 if(admitted.error||!Number.isInteger(admitted.count))return finish('selective_stage_unavailable');
 if(admitted.count===0)return finish();
 if(admitted.count<0||admitted.count>SELECTIVE_MAX)return finish('selective_sample_limit');
 if(!validDeployment(deploymentSha))return finish('selective_deployment_unverified');
 // Do not claim or read a source outside an explicitly admitted UTC/deployment window.
 const select=db.from(TABLE).select('id,organization_id,intake_item_id,source_sha256,attempts,status,original_name,format_profile,lease_until',{count:'exact'})
  .eq('parser_version',SELECTIVE_VERSION)
  .or('status.eq.pending,and(status.eq.processing,lease_until.lt.'+new Date(now()).toISOString()+')').limit(SELECTIVE_MAX);
 const available=await select;
 if(available.error||!Array.isArray(available.data)||available.count!==available.data.length||available.data.length>SELECTIVE_MAX)return finish('selective_stage_unavailable');
 let stages=[];
 for(const stage of available.data){
  let admission;try{admission=checkSelectiveAdmission(stage,deploymentSha,now());}catch(err){return finish(err.message);}
  if(!Number.isInteger(stage.attempts)||stage.attempts<0||stage.attempts>2)return finish('selective_stage_unavailable');
  if(stage.attempts===2){
   if(stage.status!=='processing')return finish('selective_stage_unavailable');
   const closed=await db.from(TABLE).update({status:'failed',lease_token:null,lease_until:null,error_code:'lease_exhausted',processed_at:new Date(now()).toISOString()})
    .eq('parser_version',SELECTIVE_VERSION).eq('organization_id',stage.organization_id).eq('id',stage.id).eq('status','processing').eq('attempts',2).lt('lease_until',new Date(now()).toISOString()).select('id').maybeSingle();
   if(closed.error)return finish('selective_stage_unavailable');
   if(closed.data)failed++;
   continue;
  }
  stages.push({stage,admission});
 }
 stages.sort((a,b)=>a.admission.priority-b.admission.priority||compare(a.stage.source_sha256,b.stage.source_sha256)||compare(a.stage.id,b.stage.id));
 for(const {stage} of stages.slice(0,MAX_PER_CUT)){
  if(now()-start>=70000)break;
  try{checkSelectiveAdmission(stage,deploymentSha,now());}catch(err){return finish(err.message);}
  const token=randomUUID(),timestamp=new Date(now()).toISOString();
  let claim=db.from(TABLE).update({status:'processing',attempts:stage.attempts+1,lease_token:token,lease_until:new Date(now()+180000).toISOString()})
   .eq('parser_version',SELECTIVE_VERSION).eq('id',stage.id).eq('organization_id',stage.organization_id).eq('status',stage.status).eq('attempts',stage.attempts);
  if(stage.status==='processing')claim=claim.lt('lease_until',timestamp);
  const claimed=await claim.select('id').maybeSingle();
  if(claimed.error)return finish('selective_claim_failed');
  if(!claimed.data)continue;
  let result;
  try{result=await processDocument(db,stage,{now,deploymentSha});}
  catch(err){const code=err instanceof Error?err.message:'selective_failed';
   result={status:code==='download_failed'&&stage.attempts===0?'pending':'failed',error_code:errors.has(code)?code:'selective_failed'};}
  const final=await db.from(TABLE).update({...result,lease_token:null,lease_until:null,processed_at:new Date(now()).toISOString()})
   .eq('parser_version',SELECTIVE_VERSION).eq('organization_id',stage.organization_id).eq('id',stage.id).eq('status','processing').eq('lease_token',token)
   .select('id,status,rows,format_profile,candidate_count,review_count').maybeSingle();
  if(final.error||!final.data)return finish('selective_receipt_not_saved');
  if(result.status==='review_required'){
   try{
    const saved=final.data,comp=saved.format_profile?.selectiveComparison,expected=result.format_profile.selectiveComparison;
    if(saved.status!=='review_required'||saved.candidate_count!==result.candidate_count||saved.review_count!==result.review_count||
     comp?.baselineReceiptId!==expected.baselineReceiptId||comp?.signatureSha256!==expected.signatureSha256||comp?.manifest?.sha256!==expected.manifest.sha256||
     comp?.stockChanged!==false||comp?.movementCount!==0||decodeSelectiveGroups(saved.rows,comp.manifest).length!==saved.candidate_count)reject();
   }catch{return finish('selective_receipt_unverified');}
   processed++;
  }else failed++;
 }
 return finish();
}
