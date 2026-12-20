import {NextRequest,NextResponse} from 'next/server';
import {getUserModuleAccess,isAdminRole} from '@/lib/api/module-access';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {projectHandoffPilots} from '@/lib/gerencia/os-handoff-pilots.mjs';

export const dynamic='force-dynamic';
const privateHeaders={'Cache-Control':'private, no-store'};

export async function GET(request:NextRequest) {
  const context=await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const access=await getUserModuleAccess(context.userId);
  const cases=projectHandoffPilots({
    organizationId:context.organizationId,matrix:access.access,cargo:access.cargoName,
    admin:isAdminRole(context.role),manager:context.role==='manager',
  });
  if (!cases.length) return NextResponse.json({error:'No hay recorridos de traspaso disponibles para tu perfil.'},{status:403,headers:privateHeaders});
  // This view does not read operational source records or change their authorization.
  return NextResponse.json({readOnly:true,cases},{headers:privateHeaders});
}
