import {createHash,randomUUID} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {PARSER_VERSION} from './historical-transfer-review.mjs';

export const RECOVERY_VERSION='transfer-review-v1-recovery-chunked';
export const RECOVERY_RAW_LIMIT=1500000;
const PERSISTED_LIMIT=500000, CHUNK_RAW_LIMIT=200000, MAX_CHUNKS=8;
const TABLE='bodega_transfer_document_review_stage';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const size=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const reject=(code='recovery_receipt_invalid')=>{throw new Error(code);};
function validRows(rows){return Array.isArray(rows)&&rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row));}

export function encodeRecoveryRows(rows){
 if(!validRows(rows)||!rows.length||rows.length>1000)reject();
 const raw=Buffer.from(JSON.stringify(rows),'utf8');
 if(raw.length<=PERSISTED_LIMIT)reject('recovery_original_limit_not_reproduced');
 if(raw.length>RECOVERY_RAW_LIMIT)reject('recovery_payload_limit');
 const chunks=[];let current=[],currentBytes=2;
 const flush=()=>{
  if(!current.length)return;
  const bytes=Buffer.from(JSON.stringify(current),'utf8');
  if(bytes.length>CHUNK_RAW_LIMIT||chunks.length>=MAX_CHUNKS)reject('recovery_payload_limit');
  chunks.push({ordinal:chunks.length+1,rowCount:current.length,rawBytes:bytes.length,sha256:sha(bytes),encoding:'gzip+base64',data:gzipSync(bytes).toString('base64')});
  current=[];currentBytes=2;
 };
 for(const row of rows){
  const rowBytes=size(row);
  if(rowBytes+2>CHUNK_RAW_LIMIT)reject('recovery_payload_limit');
  if(current.length&&currentBytes+rowBytes+1>CHUNK_RAW_LIMIT)flush();
  currentBytes+=rowBytes+(current.length?1:0);current.push(row);
 }
 flush();
 const encodedBytes=size(chunks);
 if(encodedBytes>PERSISTED_LIMIT)reject('recovery_payload_limit');
 const manifest={version:RECOVERY_VERSION,chunkCount:chunks.length,rowCount:rows.length,rawBytes:raw.length,encodedBytes,sha256:sha(raw)};
 return {chunks,manifest};
}

export function decodeRecoveryRows(chunks,manifest){
 if(!manifest||manifest.version!==RECOVERY_VERSION||!Array.isArray(chunks)||!chunks.length||
  chunks.length>MAX_CHUNKS||manifest.chunkCount!==chunks.length||
  !Number.isInteger(manifest.rowCount)||manifest.rowCount<1||manifest.rowCount>1000||
  !Number.isInteger(manifest.rawBytes)||manifest.rawBytes<=PERSISTED_LIMIT||manifest.rawBytes>RECOVERY_RAW_LIMIT||
  size(chunks)>PERSISTED_LIMIT||manifest.encodedBytes!==size(chunks))reject();
 const rows=[];let expanded=0;
 for(const [i,chunk] of chunks.entries()){
  if(!chunk||chunk.ordinal!==i+1||chunk.encoding!=='gzip+base64'||!Number.isInteger(chunk.rowCount)||chunk.rowCount<1||
   !Number.isInteger(chunk.rawBytes)||chunk.rawBytes<2||chunk.rawBytes>CHUNK_RAW_LIMIT||
   typeof chunk.data!=='string'||!chunk.data.length||chunk.data.length>PERSISTED_LIMIT||
   !/^[A-Za-z0-9+/]+={0,2}$/.test(chunk.data))reject();
  const packed=Buffer.from(chunk.data,'base64');
  if(packed.toString('base64')!==chunk.data)reject();
  let bytes;
  try{bytes=gunzipSync(packed,{maxOutputLength:CHUNK_RAW_LIMIT});}catch{reject();}
  if(bytes.length!==chunk.rawBytes||sha(bytes)!==chunk.sha256)reject();
  expanded+=bytes.length;
  if(expanded>RECOVERY_RAW_LIMIT+MAX_CHUNKS*2)reject();
  let part;
  try{part=JSON.parse(bytes.toString('utf8'));}catch{reject();}
  if(!validRows(part)||part.length!==chunk.rowCount||rows.length+part.length>manifest.rowCount)reject();
  rows.push(...part);
 }
 const raw=Buffer.from(JSON.stringify(rows),'utf8');
 if(rows.length!==manifest.rowCount||raw.length!==manifest.rawBytes||sha(raw)!==manifest.sha256)reject();
 return rows;
}

export function createRecoveryReceipt(result,baselineReceiptId){
 if(!baselineReceiptId||!result||!validRows(result.rows)||result.candidate_count!==result.rows.length||
  !Number.isInteger(result.review_count)||result.review_count<0||result.review_count>result.candidate_count||
  !['review_required','classified'].includes(result.status))reject();
 const {chunks,manifest}=encodeRecoveryRows(result.rows);
 if(decodeRecoveryRows(chunks,manifest).length!==result.candidate_count)reject();
 const format_profile={...(result.format_profile??{}),recovery:{...manifest,baselineReceiptId,baselineError:'review_payload_limit',movementCount:0,stockChanged:false}};
 if(size(format_profile)>200000)reject('recovery_payload_limit');
 return {...result,status:'review_required',rows:chunks,format_profile,error_code:null};
}

export async function runTransferRecovery(db,start,{processDocument,now=Date.now}){
 let processed=0,failed=0;
 const finish=(error=null)=>({processed,failed,error});
 if(now()-start>=70000)return finish();
 const admitted=await db.from(TABLE).select('id',{count:'exact',head:true}).eq('parser_version',RECOVERY_VERSION);
 if(admitted.error||admitted.count===null)return finish('recovery_stage_unavailable');
 if(admitted.count===0)return finish();
 if(admitted.count!==1)return finish('recovery_sample_limit');
 const expired=await db.from(TABLE).update({status:'failed',lease_token:null,lease_until:null,error_code:'lease_exhausted',processed_at:new Date(now()).toISOString()})
  .eq('parser_version',RECOVERY_VERSION).eq('status','processing').eq('attempts',2).lt('lease_until',new Date(now()).toISOString());
 if(expired.error)return finish('recovery_stage_unavailable');
 const timestamp=new Date(now()).toISOString();
 const available=await db.from(TABLE).select('id,organization_id,intake_item_id,source_sha256,attempts,status,lease_token,original_name')
  .eq('parser_version',RECOVERY_VERSION).lt('attempts',2).or('status.eq.pending,and(status.eq.processing,lease_until.lt.'+timestamp+')').order('created_at').order('id').limit(1).maybeSingle();
 if(available.error)return finish('recovery_stage_unavailable');
 if(!available.data)return finish();
 const stage=available.data,token=randomUUID();
 let claim=db.from(TABLE).update({status:'processing',attempts:stage.attempts+1,lease_token:token,lease_until:new Date(now()+180000).toISOString()})
  .eq('parser_version',RECOVERY_VERSION).eq('id',stage.id).eq('organization_id',stage.organization_id).eq('status',stage.status).eq('attempts',stage.attempts);
 if(stage.status==='processing')claim=claim.lt('lease_until',timestamp);
 const claimed=await claim.select('id').maybeSingle();
 if(claimed.error)return finish('recovery_claim_failed');
 if(!claimed.data)return finish();
 let result;
 try{
  const baseline=await db.from(TABLE).select('id,status,error_code').eq('organization_id',stage.organization_id).eq('intake_item_id',stage.intake_item_id).eq('source_sha256',stage.source_sha256)
   .eq('parser_version',PARSER_VERSION).eq('status','failed').eq('error_code','review_payload_limit').maybeSingle();
  if(baseline.error||!baseline.data||baseline.data.status!=='failed'||baseline.data.error_code!=='review_payload_limit')reject('recovery_baseline_unverified');
  result=createRecoveryReceipt(await processDocument(stage),baseline.data.id);
 }catch(err){
  const code=err instanceof Error?err.message:'recovery_failed';
  const known=new Set(['recovery_baseline_unverified','source_unverified','download_failed','hash_or_size_mismatch','review_payload_limit','recovery_payload_limit','recovery_original_limit_not_reproduced','recovery_receipt_invalid','invalid_xlsx_zip','unsupported_zip','zip_limits_exceeded','invalid_zip_directory','zip_expansion_limit','catalog_incomplete','warehouse_incomplete']);
  result={status:code==='download_failed'&&stage.attempts===0?'pending':'failed',error_code:known.has(code)?code:'recovery_failed'};
 }
 const final=await db.from(TABLE).update({...result,lease_token:null,lease_until:null,processed_at:new Date(now()).toISOString()})
  .eq('parser_version',RECOVERY_VERSION).eq('organization_id',stage.organization_id).eq('id',stage.id).eq('status','processing').eq('lease_token',token).select('id,status,rows,format_profile,candidate_count').maybeSingle();
 if(final.error||!final.data)return finish('recovery_receipt_not_saved');
 if(result.status==='review_required'){
  try{
   const saved=final.data,manifest=saved.format_profile?.recovery,expected=result.format_profile.recovery;
   if(saved.status!=='review_required'||saved.candidate_count!==result.candidate_count||manifest?.sha256!==expected.sha256||manifest?.baselineReceiptId!==expected.baselineReceiptId||decodeRecoveryRows(saved.rows,manifest).length!==result.candidate_count)reject();
  }catch{return finish('recovery_receipt_unverified');}
  processed++;
 }else failed++;
 return finish();
}
