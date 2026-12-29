export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext, type OrganizationSuccessContext } from '@/lib/api/organization-context';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { atomicClosePreviewAllowed } from '@/lib/maintenance/atomic-close-api.mjs';
import { parseTechnicalCloseAction, technicalCloseState, RECONCILIATION_EVENTS } from '@/lib/maintenance/technical-close-reconciliation.mjs';

const unavailable=()=>NextResponse.json({error:'La conciliación posterior todavía no está habilitada.'},{status:503});
const denied=()=>NextResponse.json({error:'Solo el mecánico asignado o el supervisor autorizado puede acceder a esta conciliación.'},{status:403});

// Same independent reviewer policy as the existing OT review endpoint. The
// transactional writer rechecks active profile/person, scope and independence.
export async function permissions(context:OrganizationSuccessContext,id:string){
  const [assigned,person,roleRows]=await Promise.all([
    requireAssignedMaintenanceExecution(context,id),
    context.supabase.from('people').select('id').eq('organization_id',context.organizationId)
      .eq('profile_id',context.userId).eq('employment_status','active').limit(2),
    context.supabase.from('user_roles').select('user_id').eq('organization_id',context.organizationId)
      .eq('user_id',context.userId).eq('role','jefe_mantencion').limit(1),
  ]);
  const activePeople=Array.isArray(person.data)?person.data:[];
  const reviewer=!person.error&&!roleRows.error&&activePeople.length===1&&(roleRows.data||[]).length===1;
  return {assigned:assigned.ok,reviewer};
}

export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const {id}=await params;
  try{
    const access=await permissions(context,id);
    if(!access.assigned&&!access.reviewer)return denied();
    const scope=await requireOperationalMaintenanceWorkOrder(context.supabase,context.organizationId,id);
    if(!scope.ok)return NextResponse.json({error:scope.error},{status:scope.status});
    const [{data:order,error:orderError},{data:closures,error:closeError}]=await Promise.all([
      context.supabase.from('maintenance_work_orders').select('id,status,canonical_asset_id,closed_at,closed_by,created_at,start_date,work_type,cost_center_id')
        .eq('organization_id',context.organizationId).eq('id',id).maybeSingle(),
      context.supabase.from('work_order_events').select('id,event_at,actor_id,payload')
        .eq('organization_id',context.organizationId).eq('work_order_id',id).eq('event_type','work_order_closed').order('id',{ascending:false}).limit(2),
    ]);
    if(orderError||closeError)throw orderError||closeError;
    if(!order||order.status!=='completed'||!order.closed_at||closures?.[0]?.payload?.technical_close!==true)
      return NextResponse.json({eligible:false});
    const close=closures[0],previous=closures[1]||null;
    const capability=await context.supabase.rpc('motil_technical_close_reconciliation_ready_v1');
    if(capability.error||capability.data!==true)return NextResponse.json({eligible:true,available:false});
    const canReview=access.reviewer&&context.userId!==order.closed_by;
    const since=Math.max(Date.parse(order.start_date||order.created_at),previous?Date.parse(previous.event_at):-Infinity);
    if(!Number.isFinite(since))throw new Error('CLOSE_INTERVAL_INVALID');
    const [schedule,evidence,cost,planSteps,costCenters]=await Promise.all([
      context.supabase.from('preventive_maintenance_schedules').select('id')
        .eq('organization_id',context.organizationId).eq('generated_work_order_id',id).eq('enabled',true).gt('frequency_hours',0).limit(2),
      context.supabase.from('work_order_runtime_evidence').select('runtime_reading_id,evidence_status,recorded_at,unavailable_reason')
        .eq('organization_id',context.organizationId).eq('work_order_id',id).maybeSingle(),
      canReview?context.supabase.from('work_order_final_cost_v1').select('parts_cost,labor_cost,effective_external_cost,total_cost,open_procurement_orders,pending_parts,unmet_material_requirements,pending_external_services,open_labor_entries,external_cost_conflict')
        .eq('organization_id',context.organizationId).eq('work_order_id',id).maybeSingle():Promise.resolve({data:null,error:null}),
      canReview?context.supabase.from('work_order_standard_plan_execution_v1').select('work_order_id',{head:true,count:'exact'})
        .eq('organization_id',context.organizationId).eq('work_order_id',id).eq('execution_status','pending'):Promise.resolve({count:0,error:null}),
      canReview?context.supabase.from('cost_centers').select('id,code,name').eq('organization_id',context.organizationId)
        .order('code',{ascending:true}).limit(500):Promise.resolve({data:[],error:null}),
    ]);
    if(schedule.error||evidence.error||cost.error||planSteps.error||costCenters.error)throw schedule.error||evidence.error||cost.error||planSteps.error||costCenters.error;
    const events:any[]=[];
    let cursor=previous?String(previous.id):'0';
    for(;;){
      const {data:page,error}=await context.supabase.from('work_order_events').select('id,event_at,actor_id,payload,event_type')
        .eq('organization_id',context.organizationId).eq('work_order_id',id)
        .in('event_type',['timer_pause','timer_terminate','preventive_hour_cycle_advanced','preventive_meter_review_required',...RECONCILIATION_EVENTS])
        .gt('id',cursor).order('id',{ascending:true}).limit(200);
      if(error)throw error;
      if(!page?.length)break;
      events.push(...page);
      const next=String(page[page.length-1].id);if(next===cursor)throw new Error('CLOSE_EVENT_CURSOR');cursor=next;
      if(page.length<200)break;
    }
    let hasMeter=false;
    const readings:Array<{id:string;meter_hours:number;recorded_at:string;source_type:string}>=[];
    if(order.canonical_asset_id){
      // Existing readings only: same organization, asset and the exact close interval.
      // No OCR, manual duplicate or automatic meter estimation.
      let readingCursor:string|null=null;
      for(;;){
        let q=context.supabase.from('asset_runtime_readings').select('id,meter_hours,recorded_at,source_type')
          .eq('organization_id',context.organizationId).eq('canonical_asset_id',order.canonical_asset_id)
          .gte('recorded_at',new Date(since).toISOString()).lte('recorded_at',order.closed_at).order('id',{ascending:true}).limit(200);
        if(readingCursor)q=q.gt('id',readingCursor);
        const {data:page,error}=await q;
        if(error)throw error;
        if(!page?.length)break;
        readings.push(...page);
        const next=String(page[page.length-1].id);if(next===readingCursor)throw new Error('CLOSE_READING_CURSOR');readingCursor=next;
        if(page.length<200)break;
      }
      const recorded=Date.parse(evidence.data?.recorded_at||'');
      hasMeter=evidence.data?.evidence_status==='meter_reading'&&recorded>=since&&recorded<=Date.parse(order.closed_at)&&readings.some(r=>r.id===evidence.data?.runtime_reading_id);
    }
    const unavailableAt=Date.parse(evidence.data?.recorded_at||'');
    const hasUnavailableEvidence=evidence.data?.evidence_status==='not_available'&&Boolean(String(evidence.data.unavailable_reason||'').trim())&&unavailableAt>=since&&unavailableAt<=Date.parse(order.closed_at);
    const needsCorrectiveMeter=['corrective','correctivo'].includes(String(order.work_type||'').toLowerCase());
    const state=technicalCloseState(close,previous,events,{hasMeter,pendingSchedule:Boolean(schedule.data?.length)});
    if(!state)throw new Error('CLOSE_STATE_INVALID');
    const safeState={...state,closedBy:undefined,attachment:state.attachment?{...state.attachment,actorId:undefined}:null};
    return NextResponse.json({eligible:true,available:true,state:safeState,canAttach:(access.assigned||canReview)&&!state.costFinalized&&!state.meterUnavailable,canReview,
      canValidate:canReview&&state.attachment?.actorId!==context.userId&&!state.costFinalized&&!state.meterUnavailable,
      meterCandidates:readings.sort((a,b)=>b.recorded_at.localeCompare(a.recorded_at)),
      hasAsset:Boolean(order.canonical_asset_id),hasCostIdentity:Boolean(order.canonical_asset_id&&order.cost_center_id),
      currentCostCenterId:order.cost_center_id,costCenters:costCenters.data||[],
      needsCorrectiveMeter,hasUnavailableEvidence,pendingPlanSteps:planSteps.count??0,cost:cost.data});
  }catch{
    return NextResponse.json({error:'No se pudo verificar el estado del cierre técnico.'},{status:500});
  }
}

export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  if(process.env.VERCEL_ENV!=='production'&&!atomicClosePreviewAllowed(process.env))return unavailable();
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const {id}=await params;
  const parsed=parseTechnicalCloseAction(await request.json().catch(()=>null));
  if(!parsed)return NextResponse.json({error:'Revisa la evidencia y la acción solicitada.'},{status:400});
  try{
    const access=await permissions(context,id);
    if(parsed.action==='attach_meter'?!(access.assigned||access.reviewer):!access.reviewer)return denied();
    const scope=await requireOperationalMaintenanceWorkOrder(context.supabase,context.organizationId,id);
    if(!scope.ok)return NextResponse.json({error:scope.error},{status:scope.status});
    const capability=await context.supabase.rpc('motil_technical_close_reconciliation_ready_v1');
    if(capability.error||capability.data!==true)return unavailable();
    const {data,error}=await context.supabase.rpc('motil_reconcile_technical_close_v1',{
      p_organization_id:context.organizationId,p_work_order_id:id,p_actor_id:context.userId,
      p_close_event_id:parsed.closeEventId,p_request_id:parsed.requestId,p_action:parsed.action,p_payload:parsed.payload,
    });
    if(error){
      if(error.code==='42501')return denied();
      if(error.code==='22023')return NextResponse.json({error:'La evidencia no coincide con la orden o el tramo registrado. Revisa y vuelve a intentar.'},{status:400});
      if(['55000','23505','23514'].includes(error.code||''))return NextResponse.json({error:'El ciclo cambió o quedan antecedentes pendientes. Actualiza antes de reintentar.',code:/^RECONCILE_[A-Z_]+$/.test(error.message||'')?error.message:undefined},{status:409});
      return NextResponse.json({error:'No se pudo confirmar la conciliación. Actualiza la orden antes de reintentar.'},{status:503});
    }
    if(!data?.ok||String(data.close_event_id)!==parsed.closeEventId)return NextResponse.json({error:'No se pudo comprobar el recibo. Actualiza antes de reintentar.'},{status:503});
    return NextResponse.json({ok:true,receipt:data});
  }catch{
    return NextResponse.json({error:'No se pudo confirmar la conciliación. Actualiza antes de reintentar.'},{status:503});
  }
}
