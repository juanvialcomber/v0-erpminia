export const dynamic='force-dynamic';
import {NextRequest,NextResponse} from 'next/server';
import {requireModuleAccess,MODULE_KEYS} from '@/lib/api/module-access';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {requireAdmin} from '@/lib/api/guard';
import {PARSER_VERSION} from '@/lib/bodega/historical-transfer-review.mjs';
import {RECOVERY_VERSION,decodeRecoveryRows} from '@/lib/bodega/historical-transfer-recovery.mjs';
const headers={'Cache-Control':'private, no-store'};
const TABLE='bodega_transfer_document_review_stage';
export async function GET(request:NextRequest){
 const access=await requireModuleAccess(request,MODULE_KEYS.BODEGA_INVENTARIO);
 if(!access.authorized)return access.response;
 const ctx=await getOrganizationContext(request);
 if(!ctx.ok)return ctx.response;
 if(access.organizationId!==ctx.organizationId||access.user.id!==ctx.userId)return NextResponse.json({error:'Organización no verificada.'},{status:403,headers});
 const org=ctx.organizationId;
 const requested=request.nextUrl.searchParams.get('id');
 if(requested&&!/^[a-f0-9-]{36}$/i.test(requested))return NextResponse.json({error:'Identificador inválido.'},{status:400,headers});
 const admin=await requireAdmin(request);
 const canInspect=admin.authorized&&admin.organizationId===org;
 if(requested&&!canInspect)return NextResponse.json({error:'Se requiere autorización documental de administrador.'},{status:403,headers});
 try {
  const count=await ctx.supabase.from('document_intake_items').select('id',{count:'exact',head:true}).eq('organization_id',org).eq('source','windows_server').eq('area','bodega').ilike('source_path','%traslados de stgo%');
  const columns='id,status,candidate_count,review_count,sheet_count,processed_at,error_code,original_name,intake_item_id,source_sha256';
  const listings=await ctx.supabase.from(TABLE).select(columns,{count:'exact'}).eq('organization_id',org).eq('parser_version',PARSER_VERSION).order('created_at').order('id').limit(1000);
  const recoveries=await ctx.supabase.from(TABLE).select('id,status,candidate_count,review_count,sheet_count,processed_at,error_code,original_name,intake_item_id,source_sha256,rows,format_profile',{count:'exact'}).eq('organization_id',org).eq('parser_version',RECOVERY_VERSION).limit(2);
  if(count.error||count.count===null||listings.error||listings.count===null||!Array.isArray(listings.data)||listings.count!==listings.data.length||
   recoveries.error||recoveries.count===null||!Array.isArray(recoveries.data)||recoveries.count!==recoveries.data.length||recoveries.count>1)throw new Error('incomplete');
  const baselines=listings.data;
  const matches=(r:{intake_item_id:string;source_sha256:string})=>baselines.filter(b=>b.intake_item_id===r.intake_item_id&&b.source_sha256===r.source_sha256&&b.status==='failed'&&b.error_code==='review_payload_limit');
  if(recoveries.data.some(r=>matches(r).length!==1))throw new Error('recovery baseline not verified');
  const publicMetadata=(r:typeof baselines[number])=>({id:r.id,status:r.status,candidate_count:r.candidate_count,review_count:r.review_count,sheet_count:r.sheet_count,processed_at:r.processed_at,error_code:r.error_code,original_name:r.original_name});
  const records=baselines.map(publicMetadata);
  const recoveryRecords=recoveries.data.map(r=>{
   const doc=publicMetadata(r);
   if(doc.status!=='review_required')return doc;
   try{
    const baseline=matches(r)[0],manifest=r.format_profile?.recovery;
    if(manifest?.baselineReceiptId!==baseline.id||manifest?.baselineError!=='review_payload_limit'||manifest?.stockChanged!==false||manifest?.movementCount!==0||decodeRecoveryRows(r.rows,manifest).length!==doc.candidate_count)throw new Error('recovery manifest not verified');
    return doc;
   }catch{return {...doc,status:'unverified',candidate_count:null,review_count:null,error_code:'recovery_receipt_unverified'};}
  });
  const recovery={staged:recoveryRecords.length,pending:recoveryRecords.filter(r=>r.status==='pending'||r.status==='processing').length,reviewRequired:recoveryRecords.filter(r=>r.status==='review_required').length,failed:recoveryRecords.filter(r=>r.status==='failed').length,unverified:recoveryRecords.filter(r=>r.status==='unverified').length,candidates:recoveryRecords.filter(r=>r.status==='review_required').reduce((n,r)=>n+(r.candidate_count??0),0)};
  const summary={sourceDocuments:count.count,staged:records.length,pending:records.filter(r=>r.status==='pending'||r.status==='processing').length,classified:records.filter(r=>r.status==='classified').length,reviewRequired:records.filter(r=>r.status==='review_required').length,failed:records.filter(r=>r.status==='failed').length,candidates:records.reduce((n,r)=>n+(r.candidate_count??0),0),reviewRows:records.reduce((n,r)=>n+(r.review_count??0),0)};
  if(summary.staged>summary.sourceDocuments)throw new Error('incomplete source scope');
  if(requested){
   const detail=await ctx.supabase.from(TABLE).select('id,original_name,source_sha256,intake_item_id,parser_version,sheet_count,candidate_count,review_count,rows,warnings,status,error_code,processed_at,format_profile').eq('organization_id',org).eq('id',requested).in('parser_version',[PARSER_VERSION,RECOVERY_VERSION]).maybeSingle();
   if(detail.error)throw detail.error;
   if(!detail.data)return NextResponse.json({error:'Documento no encontrado.'},{status:404,headers});
   const {format_profile,intake_item_id,parser_version,rows,...doc}=detail.data;
   const isRecovery=parser_version===RECOVERY_VERSION;
   let decoded=rows;
   if(isRecovery){
    const baseline=matches({intake_item_id,source_sha256:doc.source_sha256});
    if(baseline.length!==1)throw new Error('recovery baseline not verified');
    if(doc.status==='review_required'){
     const manifest=format_profile?.recovery;
     if(manifest?.baselineReceiptId!==baseline[0].id||manifest?.baselineError!=='review_payload_limit'||manifest?.stockChanged!==false||manifest?.movementCount!==0)throw new Error('recovery manifest not verified');
     decoded=decodeRecoveryRows(rows,manifest);
     if(decoded.length!==doc.candidate_count)throw new Error('recovery row count mismatch');
    }else decoded=[];
   }
   return NextResponse.json({summary,recovery,canInspect,detail:{...doc,rows:decoded,isRecovery},readOnly:true,stockChanged:false},{headers});
  }
  return NextResponse.json({summary,recovery,canInspect,documents:canInspect?records:[],recoveryDocuments:canInspect?recoveryRecords:[],readOnly:true,stockChanged:false},{headers});
 }catch{return NextResponse.json({error:'No se pudo verificar la bandeja documental.'},{status:503,headers});}
}
