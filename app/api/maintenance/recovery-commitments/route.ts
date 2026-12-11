export const dynamic='force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { loadDailyReportSummary } from '@/lib/maintenance/daily-report-summary';
import { canManageRecovery, loadRecoveryCommitments, recoveryColumns, recoveryLocalDay, validRecoveryAssignee } from '@/lib/maintenance/load-recovery-commitments';
import type { RecoveryArea, RecoveryCommitmentRow } from '@/lib/maintenance/recovery-commitments.mjs';
const headers={'Cache-Control':'private, no-store'};
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value);
const note=z.string().trim().min(10).max(1000);
const changeSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('create'),assetId:z.string().uuid(),assigneeId:z.string().uuid(),dueDate:date,note}).strict(),
  z.object({action:z.literal('reschedule'),id:z.string().uuid(),revision:z.number().int().positive(),assigneeId:z.string().uuid(),dueDate:date,note,refreshRestriction:z.boolean().optional()}).strict(),
  z.object({action:z.literal('confirm'),id:z.string().uuid(),revision:z.number().int().positive(),note}).strict(),
]);
const areas=new Set(['Mantenimiento','Bodega','Compras']);
const error=(message:string,status:number)=>NextResponse.json({error:message},{status,headers});
const receipt=(item:unknown)=>NextResponse.json({item},{headers});
export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.MANT_OPERACIONES);
  if(!access.authorized)return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  if(access.organizationId!==context.organizationId||access.user.id!==context.userId)return error('No autorizado',403);
  return NextResponse.json(await loadRecoveryCommitments(context,recoveryLocalDay(),request.nextUrl.searchParams.get('assignees')==='1'),{headers});
}
export async function POST(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.MANT_OPERACIONES,true);
  if(!access.authorized)return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  if(access.organizationId!==context.organizationId||access.user.id!==context.userId)return error('No autorizado',403);
  const parsed=changeSchema.safeParse(await request.json().catch(()=>null));
  if(!parsed.success)return error('Completa responsable, fecha y motivo de la decisión.',400);
  try{
    if(!await canManageRecovery(context))return error('Tu cargo no puede gestionar compromisos de recuperación.',403);
    const input=parsed.data,day=recoveryLocalDay(),org=context.organizationId,db=context.supabase;
    const writeFailure=(code:string|undefined)=>error(['23505','40001'].includes(code||'')?'El compromiso o su evidencia cambió. Actualiza antes de continuar.':'No se pudo registrar la decisión. Comprueba que la función esté habilitada.', ['23505','40001'].includes(code||'')?409:503);
    if(input.action==='create'){
      if(input.dueDate<day)return error('La fecha comprometida no puede estar vencida al registrarla.',400);
      const summary=await loadDailyReportSummary(context,day,null);
      const focus=summary.recoveryFocus?.entries.find(row=>row.assetId===input.assetId);
      if(summary.state!=='available'||!focus||focus.kind==='conflict'||!areas.has(focus.owner))return error('No existe una señal actual y conciliada para este equipo.',409);
      const area=focus.owner as RecoveryArea;
      if(!await validRecoveryAssignee(context,input.assigneeId,area))return error('El responsable no tiene acceso de edición al área o no está activo.',403);
      const evidence=await db.rpc('motil_recovery_observation_v1',{p_organization_id:org,p_asset_id:input.assetId,p_day:day,p_state:'unavailable'});
      if(evidence.error)return error('No se pudo comprobar la evidencia de origen.',503);
      if(typeof evidence.data!=='string'||!evidence.data)return error('La observación no es única o cambió. Concilia primero el reporte.',409);
      const result=await db.from('motil_operational_commitments').insert({
        organization_id:org,assignee_profile_id:input.assigneeId,created_by_profile_id:context.userId,
        updated_by_profile_id:context.userId,title:('Recuperación · '+focus.name).slice(0,160),detail:input.note,
        domain:area==='Bodega'?'warehouse':area==='Compras'?'coordination':'maintenance',status:'open',due_date:input.dueDate,
        source_reference:'recovery:'+input.assetId+':'+evidence.data,
        recovery_asset_id:input.assetId,recovery_source_row_id:evidence.data,recovery_work_order_id:focus.orderId,
        recovery_restriction:focus.label,recovery_area:area,
      }).select(recoveryColumns).single();
      if(result.error)return writeFailure(result.error.code);
      return receipt(result.data);
    }
    const current=await db.from('motil_operational_commitments').select(recoveryColumns).eq('organization_id',org).eq('id',input.id)
      .not('recovery_asset_id','is',null).maybeSingle().overrideTypes<RecoveryCommitmentRow,{merge:false}>();
    if(current.error)return error('No se pudo comprobar el compromiso.',503);
    if(!current.data)return error('Compromiso no encontrado.',404);
    if(current.data.status==='done'||current.data.recovery_revision!==input.revision)return error('El compromiso está cerrado o cambió. Actualiza antes de continuar.',409);
    let update:Record<string,unknown>={updated_by_profile_id:context.userId,resolution_note:input.note};
    if(input.action==='reschedule'){
      if(input.dueDate!==current.data.due_date&&input.dueDate<day)return error('Una nueva fecha no puede estar vencida.',400);
      let area=current.data.recovery_area,restriction=current.data.recovery_restriction,orderId=current.data.recovery_work_order_id;
      if(input.refreshRestriction){
        const summary=await loadDailyReportSummary(context,day,null);
        const focus=summary.recoveryFocus?.entries.find(row=>row.assetId===current.data!.recovery_asset_id);
        if(summary.state!=='available'||!focus||focus.kind==='conflict'||!areas.has(focus.owner))return error('No hay una restricción actual conciliada para actualizar.',409);
        area=focus.owner as RecoveryArea;restriction=focus.label;orderId=focus.orderId;
      }
      if(input.dueDate===current.data.due_date&&input.assigneeId===current.data.assignee_profile_id&&area===current.data.recovery_area&&restriction===current.data.recovery_restriction&&orderId===current.data.recovery_work_order_id)return error('No hay cambios que registrar.',400);
      if(!await validRecoveryAssignee(context,input.assigneeId,area))return error('Responsable no autorizado para el área.',403);
      update={...update,due_date:input.dueDate,assignee_profile_id:input.assigneeId,recovery_area:area,recovery_restriction:restriction,recovery_work_order_id:orderId,
        domain:area==='Bodega'?'warehouse':area==='Compras'?'coordination':'maintenance'};
    }else{
      const evidence=await db.rpc('motil_recovery_observation_v1',{p_organization_id:org,p_asset_id:current.data.recovery_asset_id,p_day:day,p_state:'available'});
      if(evidence.error)return error('No se pudo consultar el reporte de retorno.',503);
      if(typeof evidence.data!=='string'||!evidence.data||day<=current.data.recovery_started_on)return error('Se requiere un reporte posterior, vigente y validado como disponible. El compromiso sigue abierto.',409);
      update={...update,status:'done',recovery_return_row_id:evidence.data};
    }
    const updated=await db.from('motil_operational_commitments').update(update).eq('organization_id',org).eq('id',input.id)
      .eq('recovery_revision',input.revision).eq('status',current.data.status).select(recoveryColumns).maybeSingle();
    if(updated.error)return writeFailure(updated.error.code);
    if(!updated.data)return error('El compromiso cambió. Actualiza antes de continuar.',409);
    return receipt(updated.data);
  }catch{return error('No se pudo verificar o registrar la decisión.',503);}
}
