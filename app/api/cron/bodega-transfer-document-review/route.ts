export const dynamic='force-dynamic';
export const maxDuration=120;
import {NextRequest,NextResponse} from 'next/server';
import {createHash,randomUUID} from 'node:crypto';
import {getSupabaseServerClient} from '@/lib/supabase-server';
import {classifyTransferRows,normalizeSku,PARSER_VERSION} from '@/lib/bodega/historical-transfer-review.mjs';
import {parseHistoricalTransferXlsx} from '@/lib/bodega/historical-transfer-xlsx.mjs';
import {runTransferV2Sample} from '@/lib/bodega/historical-transfer-sample-v2.mjs';
import {runTransferRecovery,RECOVERY_RAW_LIMIT} from '@/lib/bodega/historical-transfer-recovery.mjs';
const headers={'Cache-Control':'private, no-store'};
const TABLE='bodega_transfer_document_review_stage';
const MAX_FILE_BYTES=8*1024*1024;
const MAX_FILES=12;
type DB=ReturnType<typeof getSupabaseServerClient>;
type Stage={id:string;organization_id:string;intake_item_id:string;source_sha256:string;attempts:number;status:string;lease_token:string|null;original_name:string};
type Catalog={id:string;normalized_sku:string;unit:string|null};

async function processDocument(db:DB,stage:Stage,maxRowsBytes=500000){
 const org=stage.organization_id;
 const doc=await db.from('document_intake_items').select('id,sha256,file_size_bytes,storage_bucket,storage_path,original_name')
  .eq('organization_id',org).eq('id',stage.intake_item_id).eq('source','windows_server').eq('area','bodega').ilike('source_path','%traslados de stgo%').maybeSingle();
 if(doc.error||!doc.data||doc.data.sha256!==stage.source_sha256||doc.data.storage_bucket!=='document-intake'||
  !doc.data.original_name.toLowerCase().endsWith('.xlsx')||Number(doc.data.file_size_bytes)>MAX_FILE_BYTES)throw new Error('source_unverified');
 const downloaded=await db.storage.from('document-intake').download(doc.data.storage_path);
 if(downloaded.error||!downloaded.data)throw new Error('download_failed');
 const bytes=Buffer.from(await downloaded.data.arrayBuffer());
 if(bytes.length!==Number(doc.data.file_size_bytes)||bytes.length>MAX_FILE_BYTES||createHash('sha256').update(bytes).digest('hex')!==stage.source_sha256)throw new Error('hash_or_size_mismatch');
 const parsed=parseHistoricalTransferXlsx(bytes,doc.data.original_name);
 const sku=[...new Set(parsed.rows.map(r=>normalizeSku(r.sku)).filter(Boolean))];
 const catalog:Catalog[]=[];
 for(let i=0;i<sku.length;i+=80){
  const c=await db.from('bodega_transfer_review_catalog_service_v1').select('id,normalized_sku,unit',{count:'exact'}).eq('organization_id',org).in('normalized_sku',sku.slice(i,i+80));
  if(c.error||c.count===null||!Array.isArray(c.data)||c.count!==c.data.length)throw new Error('catalog_incomplete');
  catalog.push(...c.data);
 }
 const warehouse=await db.from('warehouses').select('id,code,name',{count:'exact'}).eq('organization_id',org).eq('status','active');
 if(warehouse.error||warehouse.count===null||!Array.isArray(warehouse.data)||warehouse.data.length!==warehouse.count)throw new Error('warehouse_incomplete');
 const result=classifyTransferRows(parsed,catalog,warehouse.data);
 if(Buffer.byteLength(JSON.stringify(result.rows),'utf8')>maxRowsBytes)throw new Error('review_payload_limit');
 return {status:result.status,rows:result.rows,warnings:result.warnings,sheet_count:result.sheetCount,candidate_count:result.candidateCount,review_count:result.reviewCount,format_profile:result.status==='review_required'?parsed.formatProfile:null,error_code:null};
}

export async function GET(request:NextRequest){
 const secret=process.env.CRON_SECRET;
 if(!secret||secret.length<24||request.headers.get('authorization')!=='Bearer '+secret)return NextResponse.json({error:'No autorizado'},{status:401,headers});
 if(process.env.VERCEL_ENV!=='production')return NextResponse.json({error:'disabled_nonproduction'},{status:403,headers});
 const db=getSupabaseServerClient();
 const start=Date.now();let processed=0,failed=0;
 // Explicitly seeded rows only; no scan of storage or unseeded documents. Clear expired final attempts.
 const expired=await db.from(TABLE).update({status:'failed',lease_token:null,lease_until:null,error_code:'lease_exhausted',processed_at:new Date().toISOString()}).eq('parser_version',PARSER_VERSION).eq('status','processing').eq('attempts',2).lt('lease_until',new Date().toISOString());
 if(expired.error)return NextResponse.json({error:'stage_unavailable'},{status:503,headers});
 for(let i=0;i<MAX_FILES&&Date.now()-start<90000;i++){
  const now=new Date().toISOString();
  const available=await db.from(TABLE).select('id,organization_id,intake_item_id,source_sha256,attempts,status,lease_token,original_name')
   .eq('parser_version',PARSER_VERSION).lt('attempts',2).or('status.eq.pending,and(status.eq.processing,lease_until.lt.'+now+')').order('created_at').order('id').limit(1).maybeSingle();
  if(available.error)return NextResponse.json({error:'stage_unavailable',processed,failed},{status:503,headers});
  if(!available.data)break;
  const stage=available.data as Stage,token=randomUUID();
  let claim=db.from(TABLE).update({status:'processing',attempts:stage.attempts+1,lease_token:token,lease_until:new Date(Date.now()+180000).toISOString()})
   .eq('id',stage.id).eq('organization_id',stage.organization_id).eq('status',stage.status).eq('attempts',stage.attempts);
  if(stage.status==='processing')claim=claim.lt('lease_until',now);
  const claimed=await claim.select('id').maybeSingle();
  if(claimed.error)return NextResponse.json({error:'claim_failed',processed,failed},{status:503,headers});
  if(!claimed.data)continue;
  let result;
  try {result=await processDocument(db,stage);processed++;}
  catch(err){const code=err instanceof Error?err.message:'parse_failed';const known=['source_unverified','download_failed','hash_or_size_mismatch','invalid_xlsx_zip','unsupported_zip','zip_limits_exceeded','invalid_zip_directory','zip_expansion_limit','catalog_incomplete','warehouse_incomplete','review_payload_limit'];result={status:code==='download_failed'&&stage.attempts===0?'pending':'failed',error_code:known.includes(code)?code:'parse_failed'};failed++;}
  const final=await db.from(TABLE).update({...result,lease_token:null,lease_until:null,processed_at:new Date().toISOString()})
   .eq('organization_id',stage.organization_id).eq('id',stage.id).eq('status','processing').eq('lease_token',token).select('id').maybeSingle();
  if(final.error||!final.data)return NextResponse.json({error:'receipt_not_saved',processed,failed},{status:503,headers});
 }
 // V1 has priority; V2 runs only for explicit separate stage admissions.
 let v2;
 try {v2=await runTransferV2Sample(db,start);}catch{v2={processed:0,failed:0,error:'v2_sample_unavailable'};}
 let recovery;
 try {recovery=await runTransferRecovery(db,start,{processDocument:stage=>processDocument(db,stage,RECOVERY_RAW_LIMIT)});}catch{recovery={processed:0,failed:0,error:'recovery_unavailable'};}
 return NextResponse.json({processed,failed,v2,recovery,readOnlyEvidence:true,stockChanged:false},{headers});
}
