import {NextRequest,NextResponse} from 'next/server';
import {getOrganizationContext} from '@/lib/api/organization-context';
import {getUserModuleAccess,isAdminRole} from '@/lib/api/module-access';
import {readOperationalReviewEvidence} from '@/lib/gerencia/operational-review-evidence';
import {detectOperationalExceptions,exceptionReference,exceptionRules,exceptionRuleForReference} from '@/lib/gerencia/operational-exceptions.mjs';
import {exceptionSourceQuery,isExceptionCode} from '@/lib/gerencia/exception-source-query';
import {GANTT_EVIDENCE_LIMIT,isGanttCreationEvidenceColumnMissing,makeGanttCreationEvidence,readGanttCreationEvidence} from '@/lib/gerencia/gantt-creation-evidence.mjs';
import {canAccessException} from '@/lib/gerencia/exception-access';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
import {isCalendarDate} from '@/lib/production/stock-reconciliation.mjs';

export const dynamic='force-dynamic';
const response=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const assignmentFields='id,title,assignee_profile_id,source_reference,due_date,status,resolution_note,updated_at';
const assignmentFieldsWithEvidence=`${assignmentFields},gantt_creation_evidence` as const;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(ctx.role!=='admin'&&ctx.role!=='superadmin')return response({error:'Sólo administración puede asignar compromisos.'},403);
  const list=(withEvidence:boolean)=>{
    const commitments=ctx.supabase.from('motil_operational_commitments');
    // Two separate selects keep PostgREST's projection parser from receiving a union.
    const query=withEvidence
      ? commitments.select(assignmentFieldsWithEvidence,{count:'exact'})
      : commitments.select(assignmentFields,{count:'exact'});
    return query.eq('organization_id',ctx.organizationId).like('source_reference','gantt-review:%')
      .order('created_at',{ascending:false}).order('id').limit(100);
  };
  const [roster,firstList,schedule]=await Promise.all([
    ctx.supabase.from('profiles').select('id,full_name,role,cargos!profiles_cargo_id_fkey(role_matrix!role_matrix_cargo_id_fkey(module_key,access_level))',{count:'exact'}).eq('organization_id',ctx.organizationId).eq('status','active').order('full_name').order('id').limit(500),
    list(true),
    ctx.supabase.from('motil_gantt_assignment_history').select('id',{head:true,count:'exact'}).eq('organization_id',ctx.organizationId).limit(1),
  ]);
  const captureAvailable=!isGanttCreationEvidenceColumnMissing(firstList.error);
  const items=captureAvailable?firstList:await list(false);
  if(roster.error||items.error||roster.count!==roster.data?.length)return response({error:'No se pudo verificar la lista de responsables y compromisos.'},503);
  const history=!schedule.error&&items.data?.length?await ctx.supabase.from('motil_gantt_assignment_history').select('id,commitment_id,previous_assignee,new_assignee,previous_due_date,new_due_date,reason,created_at',{count:'exact'}).eq('organization_id',ctx.organizationId).in('commitment_id',items.data.map(item=>item.id)).order('id',{ascending:false}).limit(1000):{data:[],count:0,error:null};
  const historyComplete=!schedule.error&&!history.error&&history.count===history.data?.length;
  const publicItems=(items.data??[]).map(item=>({
    id:item.id,title:item.title,assignee_profile_id:item.assignee_profile_id,source_reference:item.source_reference,
    due_date:item.due_date,status:item.status,resolution_note:item.resolution_note,updated_at:item.updated_at,
    creationEvidence:readGanttCreationEvidence(item.source_reference,'gantt_creation_evidence' in item?item.gantt_creation_evidence:null),
  }));
  return response({assignees:(roster.data??[]).map(p=>{const cargo=Array.isArray(p.cargos)?p.cargos[0]:p.cargos;return {id:p.id,full_name:p.full_name,codes:exceptionRules.filter(rule=>isAdminRole(p.role)||(rule[1]==='rrhh'?p.role==='manager':cargo?.role_matrix?.some(row=>row.module_key===rule[4]&&row.access_level==='ED'))).map(rule=>rule[0])}}),items:publicItems,captureAvailable,total:items.count??0,scheduleAvailable:historyComplete,history:historyComplete?history.data:[]});
}

export async function POST(request:NextRequest){
  const ctx=await getOrganizationContext(request);
  if(!ctx.ok)return ctx.response;
  if(ctx.role!=='admin'&&ctx.role!=='superadmin')return response({error:'Sólo administración puede asignar compromisos.'},403);
  const body=await request.json().catch(()=>null);
  const {code,assigneeId,dueDate,day,observedCount}=body??{};
  const today=currentChileDate();
  if(typeof code!=='string'||!isExceptionCode(code)||typeof assigneeId!=='string'||!uuid.test(assigneeId)||typeof dueDate!=='string'||!isCalendarDate(dueDate)||dueDate<today||day!==today)
    return response({error:'Actualiza la evidencia y selecciona un responsable y una fecha vigente.'},422);
  const reference=exceptionReference(code,today);
  const {data:assignee,error}=await ctx.supabase.from('profiles').select('id,role').eq('organization_id',ctx.organizationId).eq('status','active').eq('id',assigneeId).maybeSingle();
  if(error)return response({error:'No se pudo comprobar el responsable.'},503);
  if(!assignee||!await canAccessException(assignee.id,assignee.role,reference,true))return response({error:'El responsable debe estar activo y tener permiso de gestión del área.'},422);
  const {access}=await getUserModuleAccess(ctx.userId);
  const areas=await readOperationalReviewEvidence(ctx,access,today);
  const exception=detectOperationalExceptions(areas).find(e=>e.code===code);
  if(!exception)return response({error:'El indicador ya no registra una excepción verificable. Actualiza la evidencia.'},409);
  // Use GET rather than HEAD so a missing column retains its PostgREST error body.
  const capability=await ctx.supabase.from('motil_operational_commitments')
    .select('gantt_creation_evidence').eq('organization_id',ctx.organizationId).limit(0);
  const captureAvailable=!isGanttCreationEvidenceColumnMissing(capability.error);
  if(capability.error&&captureAvailable)return response({error:'No se pudo comprobar la disponibilidad de la captura.'},503);
  let snapshot=null;
  if(captureAvailable){
    if(observedCount!==exception.value)return response({error:'La cantidad del indicador cambió o la vista no está actualizada. Actualiza la evidencia y vuelve a intentarlo.'},409);
    const capturedAt=new Date().toISOString();
    const source=await exceptionSourceQuery(ctx,code,today,false,true).order('id').limit(GANTT_EVIDENCE_LIMIT);
    if(source.error||source.count===null)return response({error:'No se pudieron consultar los registros de origen. No se guardó el compromiso.'},503);
    if(source.count!==observedCount||currentChileDate()!==today)return response({error:'Cambió la cantidad del indicador o terminó la jornada. Actualiza la evidencia.'},409);
    snapshot=makeGanttCreationEvidence(reference,capturedAt,source.count,source.data);
    if(!snapshot)return response({error:'No se pudo verificar la cobertura de la evidencia. No se guardó el compromiso.'},503);
  }
  const result=await ctx.supabase.from('motil_operational_commitments').insert({
    ...(snapshot?{gantt_creation_evidence:snapshot}:{}),
    organization_id:ctx.organizationId,assignee_profile_id:assignee.id,created_by_profile_id:ctx.userId,
    source_reference:reference,domain:'coordination',title:exception.name+': '+exception.label,
    detail:'Indicador observado el '+today+': '+exception.value+'. '+exception.note+' Revisar los registros de origen y documentar el resultado.',
    priority:exception.priority,status:'open',due_date:dueDate,
  }).select('id').single();
  if(result.error?.code==='23505')return response({error:'Este responsable ya tiene un compromiso para este indicador y jornada.'},409);
  if(result.error)return response({error:'No se pudo registrar el compromiso.'},503);
  return response({id:result.data.id,evidenceCaptured:!!snapshot},201);
}

export async function PATCH(request:NextRequest){
 const ctx=await getOrganizationContext(request);if(!ctx.ok)return ctx.response;
 if(ctx.role!=='admin'&&ctx.role!=='superadmin')return response({error:'Sólo administración puede modificar compromisos.'},403);
 const {id,assigneeId,dueDate,reason,updatedAt}=await request.json().catch(()=>({}))??{};
 if(typeof id!=='string'||!uuid.test(id)||typeof assigneeId!=='string'||!uuid.test(assigneeId)||typeof dueDate!=='string'||!isCalendarDate(dueDate)||dueDate<currentChileDate()||typeof reason!=='string'||reason.trim().length<10||reason.trim().length>1000||typeof updatedAt!=='string'||!Number.isFinite(Date.parse(updatedAt)))return response({error:'Indica responsable, fecha vigente y motivo del cambio.'},422);
 const task=await ctx.supabase.from('motil_operational_commitments').select('id,source_reference,status,updated_at').eq('organization_id',ctx.organizationId).eq('id',id).maybeSingle();
 if(task.error)return response({error:'No se pudo validar el compromiso.'},503);
 if(!task.data||!exceptionRuleForReference(task.data.source_reference)||task.data.status==='done'||task.data.updated_at!==updatedAt)return response({error:'El compromiso cambió o está cerrado. Actualiza la consulta.'},409);
 const person=await ctx.supabase.from('profiles').select('id,role').eq('organization_id',ctx.organizationId).eq('id',assigneeId).eq('status','active').maybeSingle();
 if(person.error)return response({error:'No se pudo validar el responsable.'},503);
 if(!person.data||!await canAccessException(person.data.id,person.data.role,task.data.source_reference,true))return response({error:'El responsable no tiene permiso vigente para gestionar el área.'},422);
 const result=await ctx.supabase.rpc('motil_change_gantt_assignment',{p_org:ctx.organizationId,p_commitment:id,p_actor:ctx.userId,p_assignee:assigneeId,p_due:dueDate,p_reason:reason.trim(),p_expected_updated_at:updatedAt});
 if(result.error?.code==='P0001'||result.error?.code==='23505')return response({error:'Cambio incompatible o compromiso modificado. Actualiza la consulta.'},409);
 if(result.error?.code==='42501')return response({error:'No autorizado para modificar este compromiso.'},403);
 if(result.error)return response({error:'No se pudo registrar el cambio.'},503);
 return response({updated:true});
}
