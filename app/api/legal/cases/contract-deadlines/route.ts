export const dynamic = 'force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';
import {MODULE_DASHBOARD_LIMIT} from '@/lib/dashboard/module-dashboard-counts.mjs';
import {projectContractDeadlines} from '@/lib/legal/management-contract-deadlines.mjs';

const headers = {'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest) {
  const access = await requireModuleAccess(request,MODULE_KEYS.LEGAL_MODULO);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId!==context.organizationId||access.user.id!==context.userId)
    return NextResponse.json({error:'Organización no disponible.'},{status:403,headers});
  const org = context.organizationId;
  const db = context.supabase;
  const unavailable = () => NextResponse.json({error:'No se pudo verificar el corte contractual.'},{status:503,headers});
  try {
    const cases = await db.from('legal_cases')
      .select('id,organization_id,source_type,source_module,source_id,title,due_at,status,legal_owner,operational_owner,metadata',{count:'exact'})
      .eq('organization_id',org).eq('source_module','contratos').in('source_type',['contract_review','contract_expiry'])
      .neq('status','closed').order('due_at',{ascending:true,nullsFirst:false}).order('id').limit(MODULE_DASHBOARD_LIMIT+1);
    if (cases.error||!cases.data||cases.count!==cases.data.length||cases.data.length>MODULE_DASHBOARD_LIMIT) return unavailable();

    const ids = [...new Set(cases.data.map(row=>row.source_id))];
    const pages = await Promise.all(Array.from({length:Math.ceil(ids.length/75)},(_,i)=>db.from('contracts')
      .select('id,organization_id,title,contract_number,contractor_name')
      .eq('organization_id',org).in('id',ids.slice(i*75,(i+1)*75))));
    if (pages.some(page=>page.error||!page.data)) return unavailable();
    const result = projectContractDeadlines(cases,{data:pages.flatMap(page=>page.data??[]),error:null},new Date());
    if (!result) return unavailable();
    const {rows,...summary} = result;
    return NextResponse.json(request.nextUrl.searchParams.get('scope')==='resumen-gerencia'?summary:{...summary,rows},{headers});
  } catch {
    return unavailable();
  }
}
