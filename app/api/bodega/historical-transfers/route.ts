export const dynamic='force-dynamic';
import {NextRequest,NextResponse} from 'next/server';
import {requireModuleAccess,MODULE_KEYS} from '@/lib/api/module-access';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {requireAdmin} from '@/lib/api/guard';
import {PARSER_VERSION} from '@/lib/bodega/historical-transfer-review.mjs';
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
  const listings=await ctx.supabase.from(TABLE).select('id,status,candidate_count,review_count,sheet_count,processed_at,error_code,original_name',{count:'exact'}).eq('organization_id',org).eq('parser_version',PARSER_VERSION).order('created_at').order('id').limit(1000);
  if(count.error||count.count===null||listings.error||listings.count===null||!Array.isArray(listings.data)||listings.count!==listings.data.length)throw new Error('incomplete');
  const records=listings.data;
  const summary={sourceDocuments:count.count,staged:records.length,pending:records.filter(r=>r.status==='pending'||r.status==='processing').length,classified:records.filter(r=>r.status==='classified').length,reviewRequired:records.filter(r=>r.status==='review_required').length,failed:records.filter(r=>r.status==='failed').length,candidates:records.reduce((n,r)=>n+(r.candidate_count??0),0),reviewRows:records.reduce((n,r)=>n+(r.review_count??0),0)};
  if(summary.staged>summary.sourceDocuments)throw new Error('incomplete source scope');
  if(requested){
   const detail=await ctx.supabase.from(TABLE).select('id,original_name,source_sha256,sheet_count,candidate_count,review_count,rows,warnings,status,error_code,processed_at').eq('organization_id',org).eq('id',requested).eq('parser_version',PARSER_VERSION).maybeSingle();
   if(detail.error)throw detail.error;
   if(!detail.data)return NextResponse.json({error:'Documento no encontrado.'},{status:404,headers});
   return NextResponse.json({summary,canInspect,detail:detail.data,readOnly:true,stockChanged:false},{headers});
  }
  return NextResponse.json({summary,canInspect,documents:canInspect?records:[],readOnly:true,stockChanged:false},{headers});
 }catch{return NextResponse.json({error:'No se pudo verificar la bandeja documental.'},{status:503,headers});}
}
