import { NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable } from '@/lib/maintenance/atomic-close-api.mjs';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function generatePreventivePreview(context:OrganizationSuccessContext,scheduleId:string,assigneeId:string|null,hourly:boolean,createdStatus=201){
  const unavailable=()=>{const r=atomicCloseUnavailable();return NextResponse.json(r.body,{status:r.status});};
  if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env))return unavailable();
  if(!uuid.test(scheduleId)||(!hourly&&(!assigneeId||!uuid.test(assigneeId)))||(assigneeId&&!uuid.test(assigneeId)))return NextResponse.json({error:'Selecciona la pauta y el responsable válido.'},{status:400});
  const ready=await context.supabase.rpc('motil_preventive_generation_preview_ready_v1');
  if(ready.error||ready.data!==true)return unavailable();
  const {data,error}=await context.supabase.rpc('motil_generate_preventive_preview_v1',{p_org:context.organizationId,p_schedule:scheduleId,p_actor:context.userId,p_assignee:assigneeId,p_hourly:hourly});
  if(error){
    if(error.message==='CLOSE_PREVIEW_UNAVAILABLE')return unavailable();
    const messages:Record<string,string>={
      PREVENTIVE_SCOPE_DENIED:'La pauta no pertenece a tu organización.',
      PREVENTIVE_CREATOR_UNVERIFIED:'No se pudo confirmar la identidad operativa del creador.',
      PREVENTIVE_ASSIGNEE_REQUIRED:'Selecciona una persona operativa activa.',
      PREVENTIVE_POINTER_CHANGED:'La pauta cambió. Actualiza antes de generar nuevamente.',
      PREVENTIVE_CYCLE_UNCHANGED:'La intervención anterior aún no avanzó al próximo ciclo.',
      PREVENTIVE_LINK_INVALID:'La OT vinculada requiere revisión de origen y estado.',
      PREVENTIVE_ASSIGNEE_CHANGED:'La OT está asignada a otra persona.',
      PREVENTIVE_ASSET_INVALID:'No se pudo confirmar el activo canónico.',
      PREVENTIVE_DISABLED:'Activa la pauta antes de generar la OT.',
      PREVENTIVE_DATE_REQUIRED:'Programa la fecha de próxima intervención.',
      PREVENTIVE_NOT_DUE:'La pauta no está vencida según el horómetro confirmado.',
      STANDARD_PLAN_NOT_APPROVED:'Revisa la aprobación y activo del plan estándar vinculado.',
      STANDARD_PLAN_ALREADY_ACTIVE:'La orden ya tiene otro plan estándar activo.',
      STANDARD_PLAN_MATERIAL_INVALID:'No se pudo verificar un material del plan.',
      CLOSE_ACTOR_DENIED:'Tu identidad no puede generar esta OT.',
      CLOSE_WORKSHOP_DENIED:'La pauta o responsable está fuera de tu faena.',
    };
    if(Object.hasOwn(messages,error.message))return NextResponse.json({error:messages[error.message],code:error.message},{status:error.code==='42501'?403:error.code==='22023'?400:409});
    return NextResponse.json({error:'No se pudo confirmar la generación. Actualiza la pauta antes de reintentar.'},{status:503});
  }
  if(!data||typeof data.workOrderId!=='string'||!uuid.test(data.workOrderId)||typeof data.existing!=='boolean'||typeof data.planApplied!=='boolean'||!Number.isSafeInteger(data.createdRequirements)||data.createdRequirements<0)return NextResponse.json({error:'No se pudo confirmar la generación. Actualiza la pauta.'},{status:503});
  return NextResponse.json(data,{status:data.existing?200:createdStatus});
}

async function schedulePlanPreview(context:OrganizationSuccessContext,scheduleId:string,planId:string|null){
 const unavailable=()=>{const r=atomicCloseUnavailable();return NextResponse.json(r.body,{status:r.status});};
 if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env))return unavailable();
 if(!uuid.test(scheduleId)||(planId!==null&&!uuid.test(planId)))return NextResponse.json({error:'Selecciona pauta y plan válidos.'},{status:400});
 const ready=await context.supabase.rpc('motil_preventive_generation_preview_ready_v1');
 if(ready.error||ready.data!==true)return unavailable();
 const result=planId===null
   ? await context.supabase.rpc('motil_propose_schedule_plan_preview_v1',{p_org:context.organizationId,p_schedule:scheduleId,p_actor:context.userId})
   : await context.supabase.rpc('motil_apply_standard_plan_schedule_preview_v1',{p_org:context.organizationId,p_schedule:scheduleId,p_plan:planId,p_actor:context.userId});
 if(result.error){
   if(result.error.message==='CLOSE_PREVIEW_UNAVAILABLE')return unavailable();
   if(result.error.code==='42501')return NextResponse.json({error:'La pauta está fuera de tu alcance autorizado.'},{status:403});
   if(result.error.code==='55000')return NextResponse.json({error:'La pauta o plan requiere revisión de estado y activo.',code:result.error.message},{status:409});
   return NextResponse.json({error:'No se pudo confirmar la operación.'},{status:503});
 }
 if(planId===null){
   if(typeof result.data!=='string'||!uuid.test(result.data))return NextResponse.json({error:'No se pudo confirmar la propuesta.'},{status:503});
   return NextResponse.json({ok:true,planId:result.data});
 }
 if(result.data?.ok!==true)return NextResponse.json({error:'No se pudo confirmar la vinculación.'},{status:503});
 return NextResponse.json({ok:true});
}
export const applyPreventivePlanPreview=(context:OrganizationSuccessContext,scheduleId:string,planId:string)=>schedulePlanPreview(context,scheduleId,planId);
export const proposePreventivePlanPreview=(context:OrganizationSuccessContext,scheduleId:string)=>schedulePlanPreview(context,scheduleId,null);

// MB15 editor transport; don't fall back to direct schedule writes.
export async function administerPreventiveSchedulePreview(context:OrganizationSuccessContext,action:'create'|'toggle',input:Record<string,unknown>){
 const unavailable=()=>{const r=atomicCloseUnavailable();return NextResponse.json(r.body,{status:r.status});};
 if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env))return unavailable();
 if(action==='create'&&(typeof input.p_asset!=='string'||!uuid.test(input.p_asset)||typeof input.p_next!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(input.p_next)))return NextResponse.json({error:'Selecciona un equipo y fecha válidos.'},{status:400});
 if(action==='toggle'&&(typeof input.p_schedule!=='string'||!uuid.test(input.p_schedule)||typeof input.p_expected!=='boolean'||typeof input.p_enabled!=='boolean'||input.p_expected===input.p_enabled))return NextResponse.json({error:'Actualiza la pauta antes de cambiar su estado.'},{status:400});
 const ready=await context.supabase.rpc('motil_preventive_generation_preview_ready_v1');
 if(ready.error||ready.data!==true)return unavailable();
 const result=action==='create'
  ? await context.supabase.rpc('motil_create_preventive_schedule_preview_v2',{...input,p_org:context.organizationId,p_actor:context.userId})
  : await context.supabase.rpc('motil_set_preventive_schedule_enabled_preview_v2',{...input,p_org:context.organizationId,p_actor:context.userId});
 if(result.error){
  const code=result.error.message;
  if(code==='CLOSE_PREVIEW_UNAVAILABLE')return unavailable();
  const messages:Record<string,string>={
   PREVENTIVE_SCHEDULE_INPUT_INVALID:'Revisa el equipo, frecuencia, fecha y duración de la pauta.',
   PREVENTIVE_LINK_REVIEW_REQUIRED:'La pauta está vinculada a una OT que requiere revisión. No se cambió su estado.',
   PREVENTIVE_POINTER_CHANGED:'La pauta cambió. Actualiza antes de volver a intentarlo.',
   PREVENTIVE_LINK_INVALID:'No se pudo confirmar la OT vinculada.',
   PREVENTIVE_SCOPE_DENIED:'No se encontró la pauta en tu organización.',
   PREVENTIVE_ASSET_INVALID:'El equipo no tiene una identidad canónica activa y verificada.',
   CLOSE_WORKSHOP_DENIED:'La pauta está fuera de tu faena.',
   CLOSE_ACTOR_DENIED:'Tu cargo no puede administrar esta pauta.',
  };
  if(Object.hasOwn(messages,code))return NextResponse.json({error:messages[code],code},{status:result.error.code==='42501'?403:result.error.code==='22023'?400:409});
  return NextResponse.json({error:'No se pudo confirmar el cambio de la pauta. Actualiza antes de reintentar.'},{status:503});
 }
 if(action==='create'){
  if(typeof result.data!=='string'||!uuid.test(result.data))return NextResponse.json({error:'No se pudo confirmar la creación. Actualiza las pautas.'},{status:503});
  return NextResponse.json({id:result.data},{status:201});
 }
 if(result.data?.ok!==true||result.data.enabled!==input.p_enabled)return NextResponse.json({error:'No se pudo confirmar el estado. Actualiza las pautas.'},{status:503});
 return NextResponse.json(result.data);
}
