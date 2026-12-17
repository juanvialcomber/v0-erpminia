import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {getUserModuleAccess,isAdminRole} from '@/lib/api/module-access';
import {readOperationalReviewEvidence} from '@/lib/gerencia/operational-review-evidence';
import {detectOperationalExceptions,exceptionReference,exceptionRules} from '@/lib/gerencia/operational-exceptions.mjs';
import {canAccessException} from '@/lib/gerencia/exception-access';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {isCalendarDate} from '@/lib/production/stock-reconciliation.mjs';

export const dynamic='force-dynamic';
const response=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(ctx.role!=='admin'&&ctx.role!=='superadmin')return response({error:'Sólo administración puede asignar compromisos.'},403);
  const [roster,items]=await Promise.all([
    ctx.supabase.from('profiles').select('id,full_name,role,cargos!profiles_cargo_id_fkey(role_matrix!role_matrix_cargo_id_fkey(module_key,access_level))',{count:'exact'}).eq('organization_id',ctx.organizationId).eq('status','active').order('full_name').order('id').limit(500),
    ctx.supabase.from('motil_operational_commitments').select('id,title,assignee_profile_id,source_reference,due_date,status,resolution_note',{count:'exact'}).eq('organization_id',ctx.organizationId).like('source_reference','gantt-review:%').order('created_at',{ascending:false}).order('id').limit(100),
  ]);
  if(roster.error||items.error||roster.count!==roster.data?.length)return response({error:'No se pudo verificar la lista de responsables y compromisos.'},503);
  return response({assignees:(roster.data??[]).map(p=>{const cargo=Array.isArray(p.cargos)?p.cargos[0]:p.cargos;return {id:p.id,full_name:p.full_name,codes:exceptionRules.filter(rule=>isAdminRole(p.role)||(rule[1]==='rrhh'?p.role==='manager':cargo?.role_matrix?.some(row=>row.module_key===rule[4]&&row.access_level==='ED'))).map(rule=>rule[0])}}),items:items.data??[],total:items.count??0});
}

export async function POST(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(ctx.role!=='admin'&&ctx.role!=='superadmin')return response({error:'Sólo administración puede asignar compromisos.'},403);
  const body=await request.json().catch(()=>null);
  const {code,assigneeId,dueDate,day}=body??{};
  const today=currentChileDate();
  if(typeof code!=='string'||typeof assigneeId!=='string'||!uuid.test(assigneeId)||typeof dueDate!=='string'||!isCalendarDate(dueDate)||dueDate<today||day!==today)
    return response({error:'Actualiza la evidencia y selecciona un responsable y una fecha vigente.'},422);
  const reference=exceptionReference(code,today);
  const {data:assignee,error}=await ctx.supabase.from('profiles').select('id,role').eq('organization_id',ctx.organizationId).eq('status','active').eq('id',assigneeId).maybeSingle();
  if(error)return response({error:'No se pudo comprobar el responsable.'},503);
  if(!assignee||!await canAccessException(assignee.id,assignee.role,reference,true))return response({error:'El responsable debe estar activo y tener permiso de gestión del área.'},422);
  const {access}=await getUserModuleAccess(ctx.userId);
  const areas=await readOperationalReviewEvidence(ctx,access,today);
  const exception=detectOperationalExceptions(areas).find(e=>e.code===code);
  if(!exception)return response({error:'El indicador ya no registra una excepción verificable. Actualiza la evidencia.'},409);
  const result=await ctx.supabase.from('motil_operational_commitments').insert({
    organization_id:ctx.organizationId,assignee_profile_id:assignee.id,created_by_profile_id:ctx.userId,
    source_reference:reference,domain:'coordination',title:exception.name+': '+exception.label,
    detail:'Indicador observado el '+today+': '+exception.value+'. '+exception.note+' Revisar los registros de origen y documentar el resultado.',
    priority:exception.priority,status:'open',due_date:dueDate,
  }).select('id').single();
  if(result.error?.code==='23505')return response({error:'Este responsable ya tiene un compromiso para este indicador y jornada.'},409);
  if(result.error)return response({error:'No se pudo registrar el compromiso.'},503);
  return response({id:result.data.id},201);
}
