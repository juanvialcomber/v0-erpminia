export const dynamic='force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {isGeneralManagerCargo} from '@/lib/dashboard/general-management.mjs';
import {getUserModuleAccess} from '@/lib/api/module-access';
import {readGerenciaProjectCoverage} from '@/lib/project-control/gerencia-evidence-coverage.mjs';

const headers={'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest){
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const notEnabled=()=>NextResponse.json({status:'not_enabled'},{status:403,headers});
  const unavailable=()=>NextResponse.json({status:'unavailable'},{status:503,headers});
  try{
    const profile=await getUserModuleAccess(context.userId);
    if(!profile.hasCargo||!profile.cargoId||!isGeneralManagerCargo(profile.cargoName))return notEnabled();
    const result=await context.supabase.rpc('motil_gerencia_project_evidence_summary_v1',{
      p_org:context.organizationId,p_actor:context.userId,
    });
    if(result.error&&['42501','PGRST202','42883'].includes(result.error.code))return notEnabled();
    if(result.error)return unavailable();
    const coverage=readGerenciaProjectCoverage(result.data,Date.now());
    if(!coverage)return unavailable();
    return NextResponse.json({source:coverage.source,total:coverage.total,cut:coverage.cut,
      generatedAt:coverage.generatedAt,counts:coverage.counts},{headers});
  }catch{return unavailable();}
}
