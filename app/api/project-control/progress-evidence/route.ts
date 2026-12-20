export const dynamic='force-dynamic';

import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {sharedProjectId} from '@/lib/project-control/project-review-links.mjs';
import {projectChileDate, projectProgressEvidence, PROJECT_HISTORY_LIMIT, validProgressCut} from '@/lib/project-control/progress-evidence.mjs';

const headers={'Cache-Control':'private, no-store'};
const fail=(status:number,error:string)=>NextResponse.json({error},{status,headers});
const groups=(ids:string[],size:number)=>Array.from({length:Math.ceil(ids.length/size)},(_,index)=>ids.slice(index*size,(index+1)*size));

export async function GET(request:NextRequest) {
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const now=new Date(),today=projectChileDate(now);
  const dates=request.nextUrl.searchParams.getAll('corte');
  const cut=dates[0]??today;
  if(dates.length>1||!validProgressCut(cut,today))return fail(400,'Selecciona una fecha de corte válida y no futura.');

  const org=context.organizationId;
  const db=context.supabase;
  const incomplete=()=>fail(503,'No se pudo verificar el corte completo de la cartera.');
  try{
    // Gate with the original portfolio RPC and actor. The year is required by
    // that RPC; the evidence cut below is independent of the budget year.
    const access=await db.rpc('project_control_portfolio_v1',{p_organization_id:org,p_actor_id:context.userId,p_year:2027});
    if(access.error?.code==='42501')return fail(403,'La cartera conserva su acceso de Ingeniería y Finanzas.');
    if(access.error||!access.data)return incomplete();
    const portfolio=access.data;
    if(!['engineering','finance'].includes(portfolio.area))return fail(403,'La evidencia de avance está reservada a Ingeniería y Finanzas.');
    if(!Array.isArray(portfolio.projects)||portfolio.projects.length!==portfolio.project_total)return incomplete();
    const ids=portfolio.projects.map((row:{id:string})=>sharedProjectId(row.id));
    if(ids.some((id:string|null)=>!id)||new Set(ids).size!==ids.length)return incomplete();
    const parts=await Promise.all(groups(ids,25).map(batch=>db.from('project_control_progress')
      .select('id,organization_id,project_id,observed_on,recorded_at,physical_progress_pct,source_reference,source_document_id,source_sha256',{count:'exact'})
      .eq('organization_id',org).in('project_id',batch).lte('observed_on',cut)
      .order('observed_on',{ascending:false}).order('recorded_at',{ascending:false}).order('id').limit(PROJECT_HISTORY_LIMIT+1)));
    if(parts.some(part=>part.error||!part.data||part.count!==part.data.length))return incomplete();
    const history=parts.flatMap(part=>part.data??[]);
    if(history.length>PROJECT_HISTORY_LIMIT)return incomplete();
    const docIds=[...new Set(history.flatMap(observation=>observation.source_document_id?[observation.source_document_id]:[]))];
    const linked=await Promise.all(groups(docIds,60).map(batch=>db.from('document_intake_items')
      .select('id,organization_id,original_name,area,status,storage_bucket,sha256',{count:'exact'})
      .eq('organization_id',org).eq('area','ingenieria').in('id',batch)));
    if(linked.some(part=>part.error||!part.data||part.count!==part.data.length))return incomplete();
    const snapshot=projectProgressEvidence({portfolio,history,documents:linked.flatMap(part=>part.data??[]),
      organizationId:org,cut,today,generatedAt:now.toISOString()});
    return snapshot?NextResponse.json(snapshot,{headers}):incomplete();
  }catch{return incomplete();}
}
