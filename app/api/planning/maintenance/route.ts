export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext, type OrganizationSuccessContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { getMaintenanceWorkOrderCreationCapability } from '@/lib/maintenance/work-order-create-access';
import { resolveWorkshopHeadScope } from '@/lib/maintenance/workshop-site-scope';
import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from '@/lib/maintenance/atomic-close-api.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function calendarDate(value:unknown):value is string{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const ms=Date.parse(value+'T00:00:00Z');return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value;
}
async function planningAccess(context:OrganizationSuccessContext){
 const [operations,resources,workshop]=await Promise.all([
   getModuleAccessLevel(context.userId,context.role,MODULE_KEYS.MANT_OPERACIONES),
   getModuleAccessLevel(context.userId,context.role,MODULE_KEYS.MANT_RECURSOS),
   resolveWorkshopHeadScope(context),
 ]);
 // The aggregate dashboard presently includes all sites. Workshop heads and
 // execution profiles must not receive cross-site planning data.
 const canRead=context.role!=='tecnico'&&!workshop.isWorkshopHead&&['ED','LEC'].includes(operations);
 const creator=context.role!=='tecnico'&&operations==='ED'?await getMaintenanceWorkOrderCreationCapability(context):null;
 return {canRead,canReplan:creator?.canCreate===true,canManageWindows:context.role!=='tecnico'&&!workshop.isWorkshopHead&&resources==='ED'};
}
function planningError(error:{message?:string;code?:string}){
 const messages:Record<string,string>={
 PLANNING_ORDER_NOT_REPLANNABLE:'La OT ya tiene ejecución o no admite reprogramación.',
 PLANNING_PREIMAGE_CHANGED:'La programación cambió. Actualiza y vuelve a seleccionar la OT.',
 PLANNING_ASSIGNEE_UNAVAILABLE:'La persona seleccionada no está activa y vinculada.',
 PLANNING_ASSIGNEE_SUPPORT_CONFLICT:'Retira primero al responsable de los apoyos de esta OT.',
 PLANNING_PERSON_DOUBLE_BOOKED:'La persona ya tiene otra OT programada ese día.',
 PLANNING_ASSET_DOUBLE_BOOKED:'El equipo ya tiene otra OT programada ese día.',
 PLANNING_RESOURCE_UNAVAILABLE:'La persona o el equipo no está disponible en esa fecha.',
 PLANNING_RESOURCE_SCOPE_DENIED:'El recurso no pertenece a la organización activa.',
 };
 if(error.message&&Object.hasOwn(messages,error.message))return NextResponse.json({error:messages[error.message],code:error.message},{status:error.code==='42501'?403:409});
 if(error.message==='CLOSE_PREVIEW_UNAVAILABLE'){const r=atomicCloseUnavailable();return NextResponse.json(r.body,{status:r.status});}
 const r=atomicWriterError(error);return NextResponse.json(r.body,{status:r.status});
}

const CLOSED_STATUSES = new Set(['completed', 'closed', 'cancelled', 'canceled']);

type WorkOrderRow = {
  id: string;
  work_order_number: string | null;
  title: string | null;
  status: string | null;
  priority: string | null;
  scheduled_date: string | null;
  planned_duration_hours: number | null;
  assigned_person_id: string | null;
  assigned_to_name: string | null;
  canonical_asset_id: string | null;
  asset_id: string | null;
  updated_at: string | null;
  timer_status: string | null;
};

type WindowRow = {
  id: string;
  resource_type: 'person' | 'asset';
  resource_id: string;
  start_date: string;
  end_date: string;
  availability: 'available' | 'unavailable';
  reason: string | null;
};

function dateInWindow(date: string | null, window: WindowRow) {
  return Boolean(date && date >= window.start_date && date <= window.end_date);
}

function normalizeStatus(value: string | null | undefined) {
  return String(value || '').trim().toLowerCase();
}

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const access=await planningAccess(context);
  if(!access.canRead)return NextResponse.json({error:'No tienes acceso a la planificación general de mantenimiento.'},{status:403});
  let planningMutationReady=false;
  if(process.env.VERCEL_ENV === 'production' || atomicClosePreviewAllowed(process.env)){
    try{const result=await context.supabase.rpc('motil_planning_preview_ready_v1');planningMutationReady=!result.error&&result.data===true;}catch{/* Fail closed; retain read-only dashboard. */}
  }

  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const until = new Date(from);
  until.setDate(until.getDate() + 45);
  const weekUntil = new Date(from);
  weekUntil.setDate(weekUntil.getDate() + 6);
  const fromDate = from.toISOString().slice(0, 10);
  const untilDate = until.toISOString().slice(0, 10);
  const weekUntilDate = weekUntil.toISOString().slice(0, 10);

  const [workOrdersResult, preventiveResult, peopleResult, assetsResult, windowsResult, priorityResult, standardPlansResult] = await Promise.all([
    context.supabase
      .from('maintenance_work_orders')
      .select('id, work_order_number, title, status, priority, scheduled_date, planned_duration_hours, assigned_person_id, assigned_to_name, canonical_asset_id, asset_id, updated_at, timer_status')
      .eq('organization_id', context.organizationId)
      .gte('scheduled_date', fromDate)
      .lte('scheduled_date', untilDate)
      .order('scheduled_date', { ascending: true })
      .limit(500),
    context.supabase
      .from('preventive_maintenance_schedules')
      .select('id, task_name, priority, next_scheduled_date, estimated_duration_hours, canonical_asset_id, generated_work_order_id')
      .eq('organization_id', context.organizationId)
      .eq('enabled', true)
      .gte('next_scheduled_date', fromDate)
      .lte('next_scheduled_date', untilDate)
      .order('next_scheduled_date', { ascending: true })
      .limit(500),
    context.supabase
      .from('people')
      .select('id, full_name, role_title, employment_status')
      .eq('organization_id', context.organizationId)
      .order('full_name', { ascending: true })
      .limit(1000),
    context.supabase
      .from('maintenance_canonical_assets_v1')
      .select('id, asset_code, name, asset_type')
      .eq('organization_id', context.organizationId)
      .order('name', { ascending: true })
      .limit(1000),
    context.supabase
      .from('maintenance_resource_windows')
      .select('id, resource_type, resource_id, start_date, end_date, availability, reason')
      .eq('organization_id', context.organizationId)
      .lte('start_date', untilDate)
      .gte('end_date', fromDate)
      .order('start_date', { ascending: true })
      .limit(1000),
    context.supabase
      .from('planning_maintenance_priority_v1')
      .select('source_row_id,canonical_asset_id,asset_code,asset_name,mine_raw,meter_unit,interval_mp,current_reading_at,current_reading,remaining_meter,criticality_raw,priority,recommended_action,scheduled_date,programming_status_raw,responsible_raw,parts_status_raw,source_file,imported_at')
      .eq('organization_id', context.organizationId)
      .in('priority', ['P1 - VENCIDO','P2 - INMEDIATO','P3 - PROGRAMAR','P4 - PLANIFICAR'])
      .limit(200),
    context.supabase
      .from('maintenance_standard_job_plans')
      .select('id,plan_code,name,status,canonical_asset_id,estimated_duration_hours,proposed_by,updated_at')
      .eq('organization_id', context.organizationId)
      .in('status', ['proposed','approved'])
      .order('updated_at', { ascending: false })
      .limit(200),
  ]);

  const errors = [workOrdersResult.error, preventiveResult.error, peopleResult.error, assetsResult.error, windowsResult.error, priorityResult.error, standardPlansResult.error].filter(Boolean);
  if (errors.length > 0) {
    return NextResponse.json({ error: 'No se pudo cargar la planificación operacional.' }, { status: 500 });
  }

  const workOrders = ((workOrdersResult.data || []) as WorkOrderRow[]).filter(
    (row) => !CLOSED_STATUSES.has(normalizeStatus(row.status)),
  );
  const windows = (windowsResult.data || []) as WindowRow[];
  const workOrderIds = workOrders.map((row) => row.id).filter(Boolean);
  let actualShortageWorkOrderIds = new Set<string>();
  if (workOrderIds.length > 0) {
    const { data: requirements, error: requirementsError } = await context.supabase
      .from('work_order_material_requirements')
      .select('work_order_id,quantity_shortage,status')
      .eq('organization_id', context.organizationId)
      .in('work_order_id', workOrderIds)
      .gt('quantity_shortage', 0)
      .limit(1000);
    if (requirementsError) {
      return NextResponse.json({ error: 'No se pudo verificar cobertura real de materiales.' }, { status: 500 });
    }
    actualShortageWorkOrderIds = new Set((requirements || []).map((row: any) => String(row.work_order_id || '')).filter(Boolean));
  }
  const conflicts: Array<{ type: string; workOrderId: string; detail: string }> = [];

  for (const workOrder of workOrders) {
    if (!workOrder.scheduled_date) continue;

    if (workOrder.assigned_person_id) {
      const overlaps = workOrders.filter(
        (candidate) =>
          candidate.id !== workOrder.id &&
          candidate.scheduled_date === workOrder.scheduled_date &&
          candidate.assigned_person_id === workOrder.assigned_person_id,
      );
      if (overlaps.length > 0) {
        conflicts.push({ type: 'person_double_booking', workOrderId: workOrder.id, detail: 'La persona tiene más de una OT programada el mismo día.' });
      }
      const blocked = windows.some(
        (window) =>
          window.resource_type === 'person' &&
          window.resource_id === workOrder.assigned_person_id &&
          window.availability === 'unavailable' &&
          dateInWindow(workOrder.scheduled_date, window),
      );
      if (blocked) conflicts.push({ type: 'person_unavailable', workOrderId: workOrder.id, detail: 'La persona figura como no disponible en esa fecha.' });
    }

    if (workOrder.canonical_asset_id) {
      const overlaps = workOrders.filter(
        (candidate) =>
          candidate.id !== workOrder.id &&
          candidate.scheduled_date === workOrder.scheduled_date &&
          candidate.canonical_asset_id === workOrder.canonical_asset_id,
      );
      if (overlaps.length > 0) {
        conflicts.push({ type: 'asset_double_booking', workOrderId: workOrder.id, detail: 'El equipo tiene más de una OT programada el mismo día.' });
      }
      const blocked = windows.some(
        (window) =>
          window.resource_type === 'asset' &&
          (window.resource_id === workOrder.canonical_asset_id || window.resource_id === workOrder.asset_id) &&
          window.availability === 'unavailable' &&
          dateInWindow(workOrder.scheduled_date, window),
      );
      if (blocked) conflicts.push({ type: 'asset_unavailable', workOrderId: workOrder.id, detail: 'El equipo figura como no disponible en esa fecha.' });
    }
  }

  const plannedHoursByPerson = new Map<string, number>();
  for (const workOrder of workOrders) {
    if (!workOrder.assigned_person_id) continue;
    plannedHoursByPerson.set(
      workOrder.assigned_person_id,
      (plannedHoursByPerson.get(workOrder.assigned_person_id) || 0) + Number(workOrder.planned_duration_hours || 0),
    );
  }

  const priorityRank = new Map([
    ['P1 - VENCIDO', 1],
    ['P2 - INMEDIATO', 2],
    ['P3 - PROGRAMAR', 3],
    ['P4 - PLANIFICAR', 4],
  ]);
  const openByAsset = new Map<string, WorkOrderRow[]>();
  for (const workOrder of workOrders) {
    if (!workOrder.canonical_asset_id) continue;
    const rows = openByAsset.get(workOrder.canonical_asset_id) || [];
    rows.push(workOrder);
    openByAsset.set(workOrder.canonical_asset_id, rows);
  }
  const plansByAsset = new Map<string, any[]>();
  for (const plan of standardPlansResult.data || []) {
    if (!plan.canonical_asset_id) continue;
    const rows = plansByAsset.get(plan.canonical_asset_id) || [];
    rows.push(plan);
    plansByAsset.set(plan.canonical_asset_id, rows);
  }
  const weeklyDecisions = (priorityResult.data || [])
    .map((row: any) => {
      const assetId = String(row.canonical_asset_id || '');
      const assetOrders = openByAsset.get(assetId) || [];
      const scheduledOrder = assetOrders.find((item) => item.scheduled_date && item.scheduled_date >= fromDate && item.scheduled_date <= weekUntilDate);
      const standardPlan = (plansByAsset.get(assetId) || [])[0] || null;
      const partsStatus = String(row.parts_status_raw || '').trim();
      const actualMaterialShortage = assetOrders.some((item) => actualShortageWorkOrderIds.has(item.id));
      const readingAt = row.current_reading_at ? new Date(row.current_reading_at) : null;
      const readingAgeDays = readingAt && Number.isFinite(readingAt.getTime())
        ? Math.max(0, Math.floor((from.getTime() - readingAt.getTime()) / 86400000))
        : null;
      const evidenceFreshness = readingAgeDays == null ? 'unknown' : readingAgeDays <= 30 ? 'current' : 'stale';
      return {
        sourceRowId: row.source_row_id || null,
        canonicalAssetId: assetId || null,
        assetCode: row.asset_code || null,
        assetName: row.asset_name || row.asset_code || null,
        site: row.mine_raw || null,
        priority: row.priority || null,
        recommendedAction: row.recommended_action || null,
        criticality: row.criticality_raw || null,
        meterUnit: row.meter_unit || null,
        interval: row.interval_mp == null ? null : Number(row.interval_mp),
        currentReading: row.current_reading == null ? null : Number(row.current_reading),
        currentReadingAt: row.current_reading_at || null,
        remainingMeter: row.remaining_meter == null ? null : Number(row.remaining_meter),
        sourcePartsStatus: partsStatus || null,
        actualMaterialShortage,
        evidenceFreshness,
        readingAgeDays,
        sourceFile: row.source_file || null,
        sourceImportedAt: row.imported_at || null,
        scheduledWorkOrder: scheduledOrder || null,
        openWorkOrderCount: assetOrders.length,
        standardPlan: standardPlan ? {
          id: standardPlan.id,
          planCode: standardPlan.plan_code,
          name: standardPlan.name,
          status: standardPlan.status,
          estimatedDurationHours: standardPlan.estimated_duration_hours == null ? null : Number(standardPlan.estimated_duration_hours),
          proposalSource: standardPlan.proposed_by ? 'human' : 'motil',
        } : null,
        state: scheduledOrder ? 'scheduled' : actualMaterialShortage ? 'blocked_materials' : evidenceFreshness === 'stale' ? 'stale_evidence' : standardPlan?.status === 'approved' ? 'ready' : 'review',
      };
    })
    .sort((a: any, b: any) =>
      (a.evidenceFreshness === 'stale' ? 1 : 0) - (b.evidenceFreshness === 'stale' ? 1 : 0) ||
      (priorityRank.get(a.priority) || 99) - (priorityRank.get(b.priority) || 99) ||
      Number(a.remainingMeter || 0) - Number(b.remainingMeter || 0)
    )
    .slice(0, 12);

  const weeklySummary = {
    total: weeklyDecisions.length,
    critical: weeklyDecisions.filter((row: any) => row.evidenceFreshness !== 'stale' && (row.priority === 'P1 - VENCIDO' || row.priority === 'P2 - INMEDIATO')).length,
    scheduled: weeklyDecisions.filter((row: any) => row.state === 'scheduled').length,
    blockedMaterials: weeklyDecisions.filter((row: any) => row.state === 'blocked_materials').length,
    ready: weeklyDecisions.filter((row: any) => row.state === 'ready').length,
    review: weeklyDecisions.filter((row: any) => row.state === 'review').length,
    staleEvidence: weeklyDecisions.filter((row: any) => row.state === 'stale_evidence').length,
  };

  return NextResponse.json({
    period: { from: fromDate, until: untilDate },
    weekPeriod: { from: fromDate, until: weekUntilDate },
    workOrders,
    preventive: preventiveResult.data || [],
    people: peopleResult.data || [],
    assets: (assetsResult.data || []).map(row=>({...row,asset_name:row.name,criticality:null})),
    windows,
    conflicts,
    capacity: Array.from(plannedHoursByPerson.entries()).map(([personId, plannedHours]) => ({ personId, plannedHours })),
    weeklyDecisions,
    weeklySummary,
    canReplan: access.canReplan && planningMutationReady,
    canManageWindows: access.canManageWindows && planningMutationReady,
    planningMutationReady,
    source: 'canonical',
  });
}

export async function POST(request:NextRequest){
 if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)){const r=atomicCloseUnavailable();return NextResponse.json(r.body,{status:r.status});}
 const context=await getOrganizationContext(request);if(!context.ok)return context.response;
 try{
  const access=await planningAccess(context);if(!access.canManageWindows)return NextResponse.json({error:'No tienes permiso para registrar ventanas de disponibilidad.'},{status:403});
  const b=await request.json().catch(()=>null);
  if(!b||!['person','asset'].includes(b.resourceType)||typeof b.resourceId!=='string'||!UUID.test(b.resourceId)||!calendarDate(b.startDate)||!calendarDate(b.endDate)||b.endDate<b.startDate||!['available','unavailable'].includes(b.availability))return NextResponse.json({error:'Completa el recurso y un rango de fechas válido.'},{status:400});
  const {data,error}=await context.supabase.rpc('motil_planning_window_preview_v1',{p_org:context.organizationId,p_type:b.resourceType,p_resource:b.resourceId,p_from:b.startDate,p_until:b.endDate,p_availability:b.availability,p_reason:typeof b.reason==='string'?b.reason:null});
  if(error)return planningError(error);
  if(!data?.window?.id||data.window.resource_id!==b.resourceId)return NextResponse.json({error:'No se pudo confirmar la disponibilidad. Actualiza antes de reintentar.'},{status:503});
  return NextResponse.json(data,{status:data.alreadyRecorded?200:201});
 }catch{return NextResponse.json({error:'No se pudo confirmar la disponibilidad. Actualiza antes de reintentar.'},{status:503});}
}

export async function PATCH(request:NextRequest){
 if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)){const r=atomicCloseUnavailable();return NextResponse.json(r.body,{status:r.status});}
 const context=await getOrganizationContext(request);if(!context.ok)return context.response;
 try{
  const access=await planningAccess(context);if(!access.canReplan)return NextResponse.json({error:'No tienes permiso para reprogramar esta OT.'},{status:403});
  const b=await request.json().catch(()=>null);
  if(!b||typeof b.workOrderId!=='string'||!UUID.test(b.workOrderId)||!calendarDate(b.scheduledDate)||!(b.assignedPersonId===null||typeof b.assignedPersonId==='string'&&UUID.test(b.assignedPersonId))||!b.expected||typeof b.expected!=='object'||Array.isArray(b.expected))return NextResponse.json({error:'Selecciona una OT, fecha y programación vigente.'},{status:400});
  const {data,error}=await context.supabase.rpc('motil_planning_replan_preview_v1',{p_org:context.organizationId,p_ot:b.workOrderId,p_scheduled:b.scheduledDate,p_assigned:b.assignedPersonId,p_expected:b.expected});
  if(error)return planningError(error);
  if(data?.workOrder?.id!==b.workOrderId||data?.unchanged!==true&&!data?.event_id)return NextResponse.json({error:'No se pudo confirmar la programación. Actualiza antes de reintentar.'},{status:503});
  return NextResponse.json(data);
 }catch{return NextResponse.json({error:'No se pudo confirmar la programación. Actualiza antes de reintentar.'},{status:503});}
}

