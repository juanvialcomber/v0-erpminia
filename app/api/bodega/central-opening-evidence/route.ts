export const dynamic='force-dynamic';
import {NextRequest,NextResponse} from 'next/server';
import {requireModuleAccess,MODULE_KEYS} from '@/lib/api/module-access';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {requireAdmin} from '@/lib/api/guard';
import {readCentralHistoricalEvidence} from '@/lib/bodega/central-opening-evidence.mjs';

const headers={'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest){
 const access=await requireModuleAccess(request,MODULE_KEYS.BODEGA_INVENTARIO);
 if(!access.authorized)return access.response;
 const ctx=await getOrganizationContext(request);
 if(!ctx.ok)return ctx.response;
 if(access.organizationId!==ctx.organizationId||access.user.id!==ctx.userId)
  return NextResponse.json({error:'Organización no verificada.'},{status:403,headers});
 const admin=await requireAdmin(request);
 const canInspect=admin.authorized&&admin.organizationId===ctx.organizationId;
 try {
  const result=await readCentralHistoricalEvidence(ctx.supabase,ctx.organizationId,{canInspect});
  return NextResponse.json(result,{headers});
 } catch {
  return NextResponse.json({error:'No se pudo verificar el cruce documental completo.'},{status:503,headers});
 }
}
