export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { LEGAL_PROJECT_LINK_LIMIT, legalProjectContractPreview } from '@/lib/project-control/legal-project-contracts.mjs';
import { sharedProjectId } from '@/lib/project-control/project-review-links.mjs';
import { readDanielReconciliation } from '@/lib/project-control/daniel-reconciliation-source';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const year = Number(request.nextUrl.searchParams.get('year') ?? '2027');
  if (!Number.isInteger(year) || year < 2027 || year > 2100) {
    return NextResponse.json({ error: 'Año presupuestario inválido' }, { status: 400, headers });
  }
  const { data, error } = await context.supabase.rpc('project_control_portfolio_v1', {
    p_organization_id: context.organizationId,
    p_actor_id: context.userId,
    p_year: year,
  });
  if (error?.code === '42501') return NextResponse.json({ error: 'Sin acceso al control de proyectos' }, { status: 403, headers });
  if (error || !data || !Array.isArray(data.projects) || !Array.isArray(data.centers)) {
    return NextResponse.json({ error: 'No se pudo consultar la cartera de proyectos' }, { status: 503, headers });
  }
  const legalIds=request.nextUrl.searchParams.getAll('legalProject');
  if(legalIds.length) {
    if(data.area!=='legal')return NextResponse.json({error:'Revisión de contratos reservada a Legal'},{status:403,headers});
    const project=legalIds.length===1?sharedProjectId(legalIds[0]):null;
    if(!project)return NextResponse.json({error:'Identidad del proyecto no válida'},{status:400,headers});
    if(!data.projects.some((row:{id:string})=>sharedProjectId(row.id)===project))return NextResponse.json(data,{headers});
    const org=context.organizationId;
    try {
      const links=await context.supabase.from('project_control_contract_links')
        .select('contract_id,source_reference',{count:'exact'})
        .eq('organization_id',org).eq('project_id',project).order('id').limit(LEGAL_PROJECT_LINK_LIMIT);
      if(links.error||links.count===null||!links.data)throw new Error('Vínculos no disponibles');
      const ids=links.data.map(row=>sharedProjectId(row.contract_id)).filter((id):id is string=>id!==null);
      const contracts=ids.length?await context.supabase.from('contracts')
        .select('id,contract_number,title,status,end_date,file_url').eq('organization_id',org).in('id',ids)
        .limit(LEGAL_PROJECT_LINK_LIMIT):{data:[],error:null};
      if(contracts.error||!contracts.data)throw new Error('Contratos no disponibles');
      return NextResponse.json({...data,legalContracts:{projectId:project,
        ...legalProjectContractPreview(links.data,links.count,contracts.data)}},{headers});
    }catch {
      return NextResponse.json({...data,legalContractsUnavailable:true},{headers});
    }
  }
  if (request.nextUrl.searchParams.get('reconciliation') === '1') {
    if (data.area !== 'finance' && data.area !== 'engineering') {
      return NextResponse.json({ error: 'Conciliación reservada a Finanzas e Ingeniería' }, { status: 403, headers });
    }
    try {
      return NextResponse.json(await readDanielReconciliation(context, data), { headers });
    } catch {
      return NextResponse.json({ error: 'No fue posible consultar todas las fuentes de conciliación' }, { status: 503, headers });
    }
  }
  return NextResponse.json(data, { headers });
}

