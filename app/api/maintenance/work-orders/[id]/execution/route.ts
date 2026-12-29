import { currentClosureSnapshot } from '@/lib/maintenance/closure-cost-cycle.mjs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getMaintenanceWorkOrderScope, requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { summarizeWorkOrderPersonHours } from '@/lib/maintenance/work-order-person-hours.mjs';
import { isWorkOrderSupportId, readWorkOrderSupport } from '@/lib/maintenance/work-order-support.mjs';
import { filterAssigneesForWorkshop, resolveWorkshopHeadScope } from '@/lib/maintenance/workshop-site-scope';

const SUPPORT_LOCKED = new Set(['completed', 'closed', 'cancelled', 'canceled']);
const ORDER_FIELDS = 'id, work_order_number, title, description, status, assigned_to_name, assigned_person_id, workshop_site, scheduled_date, start_date, completion_date, actual_duration_hours, down_time_hours, root_cause, preventive_actions, canonical_asset_id, meter_reading, meter_unit, meter_exit_reading, total_timer_seconds, total_timer_minutes, timer_status, timer_start_time';

function missingSupportColumn(error: { code?: string; message?: string } | null) {
  return !!error && ['42703', 'PGRST204'].includes(error.code || '') && /\bsupport_people\b/.test(error.message || '');
}

type ExecutionPayload = {
  action?: 'install_part' | 'return_part' | 'add_labor' | 'add_external_service' | 'add_support' | 'remove_support' | 'set_support_hours';
  supportHours?: number | string;
  workOrderPartId?: string;
  quantity?: number;
  technicianId?: string | null;
  technicianName?: string;
  hours?: number;
  hourlyCost?: number;
  notes?: string | null;
  providerName?: string;
  serviceDescription?: string;
  documentNumber?: string | null;
  serviceDate?: string;
  amount?: number;
  serviceStatus?: 'pending' | 'approved' | 'completed';
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;

  try {
    const scope = await getMaintenanceWorkOrderScope(context.supabase, context.organizationId, id);
    const assignedExecution = context.role === 'tecnico' ? await requireAssignedMaintenanceExecution(context, id) : null;
    if (scope === 'missing') return NextResponse.json({ error: 'La orden no existe' }, { status: 404 });

    const readExecutionOrder = async () => {
      const result = await context.supabase.from('maintenance_work_orders')
        .select(`${ORDER_FIELDS}, support_people`).eq('organization_id', context.organizationId).eq('id', id).maybeSingle();
      if (!missingSupportColumn(result.error)) return { ...result, supportAvailable: !result.error };
      const legacy = await context.supabase.from('maintenance_work_orders')
        .select(ORDER_FIELDS).eq('organization_id', context.organizationId).eq('id', id).maybeSingle();
      return { ...legacy, data: legacy.data ? { ...legacy.data, support_people: [] } : null, supportAvailable: false };
    };
    const [orderResult, partsResult, laborResult, servicesResult, eventsResult, costsResult, snapshotResult, materialsResult, approvalResult , closeEventResult, supportPermResult] = await Promise.all([
      readExecutionOrder(),
      context.supabase.from('work_order_parts').select('*, stock:warehouse_stock(id, part_code, part_name, unit_cost)').eq('organization_id', context.organizationId).eq('work_order_id', id).order('created_at', { ascending: false }),
      context.supabase.from('work_order_labor_entries').select('*').eq('organization_id', context.organizationId).eq('work_order_id', id).order('created_at', { ascending: false }),
      context.supabase.from('work_order_external_services').select('*').eq('organization_id', context.organizationId).eq('work_order_id', id).order('service_date', { ascending: false }),
      context.supabase.from('work_order_events').select('*').eq('organization_id', context.organizationId).eq('work_order_id', id).order('event_at', { ascending: false }).limit(100),
      context.supabase.from('work_order_final_cost_v1').select('*').eq('organization_id', context.organizationId).eq('work_order_id', id).maybeSingle(),
      context.supabase.from('work_order_closure_cost_snapshots').select('id,closure_sequence,parts_cost,labor_cost,external_services_cost,legacy_external_cost,effective_external_cost,procurement_received_cost,procurement_currency,procurement_currency_count,total_cost,external_cost_basis,closed_at').eq('organization_id', context.organizationId).eq('work_order_id', id).order('closure_sequence', { ascending: false }).limit(1),
      context.supabase.from('work_order_material_requirements').select('id,canonical_product_id,quantity_required,quantity_available,quantity_shortage,status,notes').eq('organization_id', context.organizationId).eq('work_order_id', id),
      context.supabase.from('work_order_supervisor_reviews').select('id,status,reviewed_by_name,reviewed_at,decision_note').eq('organization_id',context.organizationId).eq('work_order_id',id).order('reviewed_at',{ascending:false}).limit(1),
      context.supabase.from('work_order_events').select('id,payload').eq('organization_id',context.organizationId).eq('work_order_id',id).eq('event_type','work_order_closed').order('id',{ascending:false}).limit(1),
      context.supabase.rpc('motil_can_manage_work_order_support_v1',{ p_org: context.organizationId, p_ot: id, p_actor: context.userId }),
    ]);

    const firstError = orderResult.error || partsResult.error || laborResult.error || servicesResult.error || eventsResult.error || costsResult.error || snapshotResult.error || materialsResult.error || approvalResult.error || closeEventResult.error;
    if (firstError) throw firstError;
    if (!orderResult.data) return NextResponse.json({ error: 'La orden no existe' }, { status: 404 });

    const productIds = Array.from(new Set((materialsResult.data || []).map(row => row.canonical_product_id).filter((id): id is string => Boolean(id))));
    const { data: materialProducts, error: materialProductsError } = productIds.length
      ? await context.supabase.from('canonical_products_v1').select('id,product_code,name,unit').eq('organization_id',context.organizationId).in('id',productIds)
      : { data: [], error: null };
    if (materialProductsError) throw materialProductsError;
    const materialNames = new Map((materialProducts || []).map(row => [row.id, row]));
    const enrichedMaterials = (materialsResult.data || []).map(row => ({ ...row, product: row.canonical_product_id ? materialNames.get(row.canonical_product_id) || null : null }));

    const { data: workers, error: workersError } = await context.supabase
      .from('people')
      .select('id,full_name,role_title,profile_id,employment_status')
      .eq('organization_id', context.organizationId)
      .eq('employment_status', 'active')
      .order('full_name');
    if (workersError) throw workersError;

    const cost = costsResult.data;
    const reconciliation=closeEventResult.data?.[0]?.payload?.technical_close===true&&snapshotResult.data?.[0]
      ? await context.supabase.from('work_order_events').select('payload').eq('organization_id',context.organizationId).eq('work_order_id',id).eq('event_type','technical_close_cost_finalized').order('id',{ascending:false}).limit(1)
      : {data:null,error:null};
    if(reconciliation.error)throw reconciliation.error;
    const snapshot = currentClosureSnapshot(snapshotResult.data?.[0], closeEventResult.data?.[0], reconciliation.data?.[0]);
    const closed = orderResult.data.status === 'completed';
    // A completed cycle displays only its immutable closure receipt. The live
    // cost row is diagnostic, never a fallback when the receipt is missing.
    const basis = closed ? snapshot?.external_cost_basis : cost?.external_cost_basis;
    const source = closed ? snapshot : cost;
    const conflict = basis === 'conflict' || (!closed && cost?.external_cost_conflict === true);
    const costs = {
      ...(cost || {
        procurement_currency_count: 0, open_procurement_orders: 0, pending_parts: 0,
        open_labor_entries: 0, pending_external_services: 0, unmet_material_requirements: 0,
        operationally_ready_to_close: false,
      }),
      parts_cost: source?.parts_cost ?? null,
      labor_cost: source?.labor_cost ?? null,
      external_cost: conflict ? null : source?.effective_external_cost ?? null,
      effective_external_cost: conflict ? null : source?.effective_external_cost ?? null,
      external_services_cost: source?.external_services_cost ?? null,
      legacy_external_cost: source?.legacy_external_cost ?? null,
      total_cost: conflict ? null : source?.total_cost ?? null,
      procurement_received_cost: source?.procurement_received_cost ?? null,
      procurement_currency: source?.procurement_currency ?? null,
      procurement_currency_count: source?.procurement_currency_count ?? null,
      external_cost_basis: basis ?? null,
      external_cost_conflict: conflict,
      cost_source: source ? (closed ? 'closure_snapshot' : 'live') : 'unavailable',
      latest_snapshot: snapshot,
    };

    const canManageSupport = supportPermResult?.data === true;
    const canAccessExecution = context.role !== 'tecnico' || assignedExecution?.ok === true || canManageSupport;
    const canWriteExecution = access.canWrite && scope === 'operational' && canAccessExecution;
    const canChangeOpenOrder = orderResult.supportAvailable && canWriteExecution && !SUPPORT_LOCKED.has(orderResult.data.status);
    const workshopScope = canChangeOpenOrder ? await resolveWorkshopHeadScope(context) : null;
    const canEditSupport = canChangeOpenOrder && canManageSupport;
    const timerBaseSeconds = Number(orderResult.data.total_timer_seconds ?? (Number(orderResult.data.total_timer_minutes || 0) * 60) ?? 0);
    let liveTimerSeconds = Number.isFinite(timerBaseSeconds) ? timerBaseSeconds : 0;
    if (orderResult.data.timer_status === 'running' && orderResult.data.timer_start_time) {
      const startedMs = Date.parse(orderResult.data.timer_start_time);
      if (Number.isFinite(startedMs) && Date.now() > startedMs) liveTimerSeconds += Math.floor((Date.now() - startedMs) / 1000);
    }
    const rawFallbackHours = Number(orderResult.data.actual_duration_hours);
    const timerHours = Math.round((liveTimerSeconds > 0 || orderResult.data.timer_status === 'running'
      ? liveTimerSeconds / 3600 : (Number.isFinite(rawFallbackHours) ? rawFallbackHours : 0)) * 100) / 100;
    const supportRoster = readWorkOrderSupport(orderResult.data.support_people);
    const personHours = canAccessExecution ? summarizeWorkOrderPersonHours({
      responsibleId: orderResult.data.assigned_person_id, responsibleName: orderResult.data.assigned_to_name,
      actualHours: timerHours, support: supportRoster, labor: laborResult.data || [],
    }) : null;
    return NextResponse.json({
      personHours,
      timerHours,
      workOrder: { ...orderResult.data, support_people: canAccessExecution ? readWorkOrderSupport(orderResult.data.support_people) : [] },
      canEditSupport,
      supportCandidates: canEditSupport && workshopScope?.isWorkshopHead ? filterAssigneesForWorkshop(workshopScope, workers || []) : canEditSupport ? (workers || []) : [],
      parts: partsResult.data || [],
      materialRequirements: enrichedMaterials,
      supervisorReview: approvalResult.data?.[0] || null,
      labor: laborResult.data || [],
      workers: workers || [],
      externalServices: servicesResult.data || [],
      events: eventsResult.data || [],
      costs,
      canEdit: canWriteExecution,
      record_scope: scope,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo cargar la ejecución de la orden';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)){const result=atomicCloseUnavailable();return NextResponse.json(result.body,{status:result.status});}
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;

  try {
    const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, id);
    if (!guard.ok) return NextResponse.json({ error: guard.error, record_scope: guard.scope }, { status: guard.status });

    const body = (await request.json()) as ExecutionPayload;
    const isSupportOrLabor = ['add_support', 'remove_support', 'set_support_hours', 'add_labor'].includes(String(body.action || ''));
    if (context.role === 'tecnico' && !isSupportOrLabor) {
      const assignedExecution = await requireAssignedMaintenanceExecution(context, id);
      if (!assignedExecution.ok) return assignedExecution.response;
    }
    if (isSupportOrLabor) {
      const perm = await context.supabase.rpc('motil_can_manage_work_order_support_v1', { p_org: context.organizationId, p_ot: id, p_actor: context.userId });
      if (perm.error || perm.data !== true) return NextResponse.json({ error: 'Solo la persona asignada o un jefe de mantención/taller autorizado puede gestionar personas y horas en una OT abierta.' }, { status: 403 });
    }

    if (body.action === 'add_support' || body.action === 'remove_support' || body.action === 'set_support_hours') {
      if (!isWorkOrderSupportId(body.technicianId) || (body.supportHours!==undefined && !['number','string'].includes(typeof body.supportHours))) return NextResponse.json({ error: 'Selecciona una persona y horas válidas.' }, { status: 400 });
      const {data,error}=await context.supabase.rpc('motil_change_work_order_support_preview_v2',{
        p_org:context.organizationId,p_ot:id,p_action:body.action,p_person:body.technicianId,
        p_hours:body.supportHours===undefined?null:String(body.supportHours),
      });
      if(error){const result=atomicWriterError(error);return NextResponse.json(result.body,{status:result.status});}
      return NextResponse.json({data});
    }

    if (body.action === 'install_part' || body.action === 'return_part') {
      if (!body.workOrderPartId || typeof body.quantity!=='number' || !Number.isSafeInteger(body.quantity) || body.quantity<=0) return NextResponse.json({ error: 'Repuesto y cantidad entera positiva son obligatorios' }, { status: 400 });
      const {data,error}=await context.supabase.rpc('motil_execution_part_preview_v1',{
        p_org:context.organizationId,p_ot:id,p_part:body.workOrderPartId,p_action:body.action,p_quantity:body.quantity,p_notes:body.notes||null,
      });
      if(error){const result=atomicWriterError(error);return NextResponse.json(result.body,{status:result.status});}
      return NextResponse.json({data});
    }

    if (body.action === 'add_labor') {
      if (!body.technicianId || typeof body.hours !== 'number' || !Number.isFinite(body.hours) || body.hours <= 0 || (body.hourlyCost !== undefined && (typeof body.hourlyCost !== 'number' || !Number.isFinite(body.hourlyCost) || body.hourlyCost < 0))) return NextResponse.json({ error: 'Persona y horas son obligatorias' }, { status: 400 });
      const { data: worker, error: workerError } = await context.supabase
        .from('people')
        .select('id,full_name,employment_status')
        .eq('organization_id', context.organizationId)
        .eq('id', body.technicianId)
        .eq('employment_status', 'active')
        .maybeSingle();
      if (workerError) throw workerError;
      if (!worker) return NextResponse.json({ error: 'La persona seleccionada no está activa en el maestro de personas.' }, { status: 400 });
      const { data, error } = await context.supabase.rpc('motil_add_work_order_labor_preview_v2', {
        p_org: context.organizationId,
        p_ot: id,
        p_worker: worker.id,
        p_hours: body.hours,
        p_hourly_cost: body.hourlyCost ?? 0,
        p_notes: body.notes || null,
      });
      if (error) {
        if (['42501','55000','22023'].includes(error.code || '')) return NextResponse.json({error:'No se pudo registrar la mano de obra. Actualiza la ficha y revisa los datos.'},{status:error.code==='42501'?403:error.code==='55000'?409:400});
        throw error;
      }
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === 'add_external_service') {
      const amount=Number(body.amount??0),status=body.serviceStatus??'approved';
      if(!body.providerName?.trim()||!body.serviceDescription?.trim()||!Number.isFinite(amount)||amount<0||!['pending','approved','completed'].includes(status))return NextResponse.json({error:'Proveedor, servicio y monto válido son obligatorios'},{status:400});
      const {data,error}=await context.supabase.rpc('motil_add_external_service_preview_v1',{
        p_org:context.organizationId,p_ot:id,p_provider:body.providerName.trim(),p_description:body.serviceDescription.trim(),
        p_document:body.documentNumber?.trim()||null,p_service_date:body.serviceDate||new Date().toISOString().slice(0,10),p_amount:amount,p_status:status,p_notes:body.notes||null,
      });
      if(error){const result=atomicWriterError(error);return NextResponse.json(result.body,{status:result.status});}
      return NextResponse.json({data},{status:201});
    }

    return NextResponse.json({ error: 'Acción no soportada' }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo registrar la ejecución de la orden';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
