export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { findOtherRunningWorkOrder } from '@/lib/maintenance/other-running-work-order';
import { getWorkOrderReleaseReadiness } from '@/lib/maintenance/work-order-release-readiness';
import { workOrderMeterPair } from '@/lib/maintenance/work-order-terrain-input.mjs';
import { readWorkOrderSupport } from '@/lib/maintenance/work-order-support.mjs';
import { filterAssigneesForWorkshop, resolveWorkshopHeadScope, workshopSiteFromRoleTitle } from '@/lib/maintenance/workshop-site-scope';

type WorkOrderPatchPayload = {
  status?: string;
  title?: string;
  description?: string | null;
  work_type?: string;
  priority?: string;
  scheduled_date?: string | null;
  assigned_person_id?: string | null;
  actual_duration_hours?: number | string | null;
  root_cause?: string | null;
  preventive_actions?: string | null;
  meter_reading?: number | string | null;
  meter_unit?: string | null;
  meter_exit_reading?: number | null;
  cost_center_id?: string | null;
};

function progressFromStatus(status: string | null) {
  if (status === 'completed') return 100;
  if (status === 'in_progress') return 50;
  return 0;
}

function isExplicitDemoRecord(row: Record<string, unknown>) {
  const value = `${String(row.title || '')} ${String(row.description || '')}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return /(^|\s)(demo|uat)(\s|$)/.test(value);
}

async function loadCanonicalAsset(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, assetId: string | null) {
  if (!assetId) return null;
  const { data, error } = await context.supabase.from('maintenance_canonical_assets_v1')
    .select('id, asset_code, name, asset_type, category, manufacturer, model, serial_number, license_plate')
    .eq('organization_id', context.organizationId).eq('id', assetId).maybeSingle();
  if (error) throw error;
  return data || null;
}

async function loadCostSummary(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, workOrderId: string) {
  const { data, error } = await context.supabase.rpc('get_work_order_cost_summary', { p_organization_id: context.organizationId, p_work_order_id: workOrderId });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  const amount = (value: unknown) => {
    if (value == null || value === '' || typeof value === 'boolean') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  return { parts: amount(row?.parts_cost), labor: amount(row?.labor_cost), external: amount(row?.external_cost), total: amount(row?.total_cost), pendingParts: Number(row?.pending_parts || 0), openLaborEntries: Number(row?.open_labor_entries || 0) };
}

async function loadCostCenters(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }) {
  const { data, error } = await context.supabase.from('cost_centers').select('id,code,name,status').eq('organization_id', context.organizationId).or('status.is.null,status.eq.active').order('code');
  if (error) throw error;
  return data || [];
}

async function loadAssignees(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }) {
  const { data, error } = await context.supabase.from('people')
    .select('id,full_name,role_title,profile_id')
    .eq('organization_id', context.organizationId)
    .eq('employment_status', 'active')
    .not('profile_id', 'is', null)
    .order('full_name');
  if (error) throw error;
  const workshopScope = await resolveWorkshopHeadScope(context);
  return filterAssigneesForWorkshop(workshopScope, data || []);
}

async function resolveAssignee(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, personId: string) {
  const { data, error } = await context.supabase.from('people')
    .select('id,full_name,role_title,profile_id,employment_status')
    .eq('organization_id', context.organizationId)
    .eq('id', personId)
    .eq('employment_status', 'active')
    .not('profile_id', 'is', null)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('El responsable seleccionado no es una persona operativa activa y vinculada.');
  return data;
}

async function loadCloseReadiness(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, workOrderId: string) {
  const { data, error } = await context.supabase.from('work_order_close_readiness_v2')
    .select('ready_to_close,next_action,missing_asset,missing_root_cause,missing_preventive_actions,missing_actual_hours,missing_runtime_evidence,runtime_evidence_status,runtime_unavailable_reason,open_procurement_orders,pending_parts,unmet_material_requirements,pending_external_services,open_labor_entries,standard_plan_steps_pending')
    .eq('organization_id', context.organizationId)
    .eq('work_order_id', workOrderId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function validateCostCenter(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, costCenterId: string) {
  const { data, error } = await context.supabase.from('cost_centers').select('id,code,name,status').eq('organization_id', context.organizationId).eq('id', costCenterId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Centro de costo no válido para esta organización');
  if (data.status && data.status !== 'active') throw new Error('El centro de costo seleccionado no está activo');
  return data;
}

async function hasOpenOperationalOrder(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, workOrderId: string) {
  const { count, error } = await context.supabase.from('procurement_operational_orders').select('id', { head: true, count: 'exact' })
    .eq('organization_id', context.organizationId).eq('work_order_id', workOrderId).in('status', ['issued', 'partially_received']);
  if (error) throw error;
  return (count || 0) > 0;
}

function mapWorkOrder(row: Record<string, unknown>, asset: Record<string, unknown> | null, costSummary?: Awaited<ReturnType<typeof loadCostSummary>>) {
  return {
    ...row,
    asset_id: row.canonical_asset_id || null,
    asset_name: asset?.name || null,
    asset_code: asset?.asset_code || null,
    asset_type: asset?.asset_type || null,
    asset_category: asset?.category || null,
    asset_manufacturer: asset?.manufacturer || null,
    asset_model: asset?.model || null,
    asset_serial_number: asset?.serial_number || null,
    asset_license_plate: asset?.license_plate || null,
    progress_percentage: progressFromStatus(String(row.status || '')),
    cost_summary: costSummary || null,
    record_scope: row.created_by ? 'operational' : 'historical',
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;
  try {
    const { data, error } = await context.supabase.from('maintenance_work_orders').select('*').eq('id', id).eq('organization_id', context.organizationId).maybeSingle();
    if (error) throw error;
    if (!data || isExplicitDemoRecord(data)) return NextResponse.json({ error: 'No se encontró la orden de trabajo' }, { status: 404 });

    const accessLevel = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
    const isExecutionRole = context.role === 'tecnico';
    const canReadModule = !isExecutionRole && (accessLevel === 'ED' || accessLevel === 'LEC');
    const assignedExecution = await requireAssignedMaintenanceExecution(context, id);
    const canExecuteAssigned = assignedExecution.ok && Boolean(data.created_by);

    if (!canReadModule && !canExecuteAssigned) {
      return assignedExecution.ok
        ? NextResponse.json({ error: 'No tienes acceso a esta orden de trabajo' }, { status: 403 })
        : assignedExecution.response;
    }

    const [asset, costSummary, closeReadiness] = await Promise.all([
      loadCanonicalAsset(context, data.canonical_asset_id || null),
      loadCostSummary(context, id),
      loadCloseReadiness(context, id),
    ]);
    const [costCenters, assignees] = canReadModule
      ? await Promise.all([loadCostCenters(context), loadAssignees(context)])
      : [[], []];
    const recordScope = data.created_by ? 'operational' : 'historical';
    return NextResponse.json({
      data: mapWorkOrder(data, asset, costSummary),
      costCenters,
      assignees,
      closeReadiness,
      canEdit: recordScope === 'operational' && (canExecuteAssigned || (accessLevel === 'ED' && !isExecutionRole)),
      assignedExecution: canExecuteAssigned,
      record_scope: recordScope,
      canonical: true,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo cargar la orden de trabajo';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;
  try {
    const accessLevel = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
    const hasModuleWrite = accessLevel === 'ED' && context.role !== 'tecnico';
    const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, id);
    if (!guard.ok) return NextResponse.json({ error: guard.error, record_scope: guard.scope }, { status: guard.status });

    const executionAccess = await requireAssignedMaintenanceExecution(context, id);
    if (!hasModuleWrite && !executionAccess.ok) return executionAccess.response;

    const body = (await request.json()) as WorkOrderPatchPayload;
    if (body.status !== undefined) {
      if (typeof body.status !== 'string') return NextResponse.json({ error: 'Estado de OT inválido.' }, { status: 400 });
      body.status = body.status.trim().toLowerCase();
      if (['completed', 'closed'].includes(body.status)) {
        return NextResponse.json({ error: 'Completa la OT desde Cierre de órdenes de trabajo, con su evidencia y revisión.' }, { status: 409 });
      }
    }
    const { data: currentOrderState, error: currentOrderStateError } = await context.supabase
      .from('maintenance_work_orders')
      .select('*')
      .eq('id', id)
      .eq('organization_id', context.organizationId)
      .single();
    if (currentOrderStateError) throw currentOrderStateError;
    if (!currentOrderState) return NextResponse.json({ error: 'No se encontró la OT.' }, { status: 404 });
    const currentStatus = String(currentOrderState.status || '').trim().toLowerCase();
    const currentWorkType = String(currentOrderState?.work_type || '').toLowerCase();
    if (['completed', 'closed', 'cancelled', 'canceled'].includes(currentStatus)) {
      return NextResponse.json({ error: 'La OT ya está cerrada o anulada y no se puede modificar.' }, { status: 409 });
    }
    if (currentWorkType === 'emergency') {
      if (body.work_type !== undefined && String(body.work_type || '').toLowerCase() !== 'emergency') {
        return NextResponse.json({ error: 'Una OTe no puede convertirse en una OT normal.' }, { status: 409 });
      }
      if (body.priority !== undefined && String(body.priority || '').toLowerCase() !== 'critical') {
        return NextResponse.json({ error: 'Una OTe conserva prioridad crítica.' }, { status: 409 });
      }
    }
    if (currentStatus === 'in_progress' && hasModuleWrite) {
      const structuralFields = ['work_type', 'priority', 'scheduled_date', 'assigned_person_id', 'cost_center_id']
        .filter((key) => (body as Record<string, unknown>)[key] !== undefined);
      if (structuralFields.length > 0) {
        return NextResponse.json({ error: 'Una OT en curso permite corregir el nombre o la descripción, pero no cambiar su planificación.' }, { status: 409 });
      }
    }
    const workshopScope = await resolveWorkshopHeadScope(context);
    if (!hasModuleWrite) {
      const mutationKeys = Object.entries(body)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key);
      const executionFields = new Set(['root_cause', 'preventive_actions', 'actual_duration_hours', 'meter_reading', 'meter_unit', 'meter_exit_reading']);
      const isStartOnly = mutationKeys.length === 1 && mutationKeys[0] === 'status' && body.status === 'in_progress';
      const isExecutionEvidenceOnly = mutationKeys.length > 0 && mutationKeys.every((key) => executionFields.has(key));
      if (!isStartOnly && !isExecutionEvidenceOnly) {
        return NextResponse.json(
          { error: 'El ejecutor asignado sólo puede iniciar su OT y registrar evidencia de su propia ejecución.' },
          { status: 403 },
        );
      }
    }
    const changesMeter = body.meter_reading !== undefined || body.meter_exit_reading !== undefined || body.meter_unit !== undefined;
    if (changesMeter) {
      if (!currentOrderState.canonical_asset_id) {
        return NextResponse.json({ error: 'Vincula un equipo antes de registrar sus lecturas.' }, { status: 400 });
      }
      const entry = body.meter_reading !== undefined ? body.meter_reading : currentOrderState.meter_reading;
      const exit = body.meter_exit_reading !== undefined ? body.meter_exit_reading : currentOrderState.meter_exit_reading;
      if (entry !== null || exit !== null) {
        const pair = workOrderMeterPair(entry, exit);
        if (!pair.ok) return NextResponse.json({ error: pair.error }, { status: 400 });
        if (body.meter_reading !== undefined) body.meter_reading = pair.entry;
        if (body.meter_exit_reading !== undefined) body.meter_exit_reading = pair.exit;
      }
      if (currentOrderState.meter_unit && body.meter_unit !== undefined && currentOrderState.meter_unit !== body.meter_unit && (currentOrderState.meter_reading != null || currentOrderState.meter_exit_reading != null)) {
        return NextResponse.json({ error: 'No puedes cambiar la unidad de una lectura ya registrada.' }, { status: 400 });
      }
    }
    const scopedUpdate = (values: Record<string, unknown>) => {
      let update = context.supabase.from('maintenance_work_orders').update(values).eq('id', id).eq('organization_id', context.organizationId);
      // Keep the observed state and assignment through the write; a concurrent close cannot be reopened here.
      update = currentOrderState.status == null ? update.is('status', null) : update.eq('status', currentOrderState.status);
      if (!hasModuleWrite && executionAccess.ok) update = update.eq('assigned_person_id', executionAccess.personId);
      return update;
    };
    function constrainMeterWrite(update: ReturnType<typeof scopedUpdate>) {
      if (!changesMeter) return update;
      for (const field of ['canonical_asset_id', 'meter_unit', 'meter_reading', 'meter_exit_reading'] as const) {
        const value = currentOrderState[field];
        update = value == null ? update.is(field, null) : update.eq(field, value);
      }
      return update;
    }
    if (body.status === 'in_progress') {
      const releaseReadiness = await getWorkOrderReleaseReadiness(context.supabase, context.organizationId, id);
      if (!releaseReadiness.ready) {
        return NextResponse.json(
          {
            error: 'La OT no está preparada para ejecución.',
            blockers: releaseReadiness.blockers,
            emergencyBypass: releaseReadiness.emergencyBypass,
          },
          { status: 409 },
        );
      }

      const other = await findOtherRunningWorkOrder(context, id);
      if (other) {
        return NextResponse.json({
          error: 'Primero pausa ' + (other.work_order_number || 'la otra OT') + ' e indica el motivo antes de iniciar esta orden.',
          concurrentWorkOrderId: other.id,
          concurrentTimerStartedAt: other.timer_start_time,
        }, { status: 409 });
      }
    }
    const updateData: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.status) updateData.status = body.status;
    if (hasModuleWrite && body.title !== undefined) {
      const title = String(body.title || '').trim();
      if (!title) return NextResponse.json({ error: 'El trabajo debe tener un nombre.' }, { status: 400 });
      updateData.title = title;
    }
    if (hasModuleWrite && body.description !== undefined) updateData.description = body.description ? String(body.description).trim() : null;
    if (hasModuleWrite && body.work_type !== undefined) updateData.work_type = String(body.work_type || '').trim() || null;
    if (hasModuleWrite && body.priority !== undefined) updateData.priority = String(body.priority || '').trim() || null;
    if (hasModuleWrite && body.scheduled_date !== undefined) updateData.scheduled_date = body.scheduled_date || null;
    if (body.assigned_person_id !== undefined) {
      if (body.assigned_person_id) {
        const assignee = await resolveAssignee(context, body.assigned_person_id);
        if (readWorkOrderSupport(currentOrderState.support_people).some((support) => support.person_id === assignee.id)) {
          return NextResponse.json({ error: 'Quita primero a esta persona de los apoyos antes de asignarla como responsable.' }, { status: 409 });
        }
        const assigneeSite = workshopSiteFromRoleTitle(assignee.role_title);
        if (workshopScope.isWorkshopHead && assigneeSite && assigneeSite !== workshopScope.site) {
          return NextResponse.json({ error: 'No puedes asignar una OT a otra mina.' }, { status: 403 });
        }
        updateData.assigned_person_id = assignee.id;
        updateData.assigned_to_name = assignee.full_name;
      } else {
        updateData.assigned_person_id = null;
        updateData.assigned_to_name = null;
      }
    }
    if (body.actual_duration_hours !== undefined) updateData.actual_duration_hours = body.actual_duration_hours;
    if (body.root_cause !== undefined) updateData.root_cause = body.root_cause;
    if (body.preventive_actions !== undefined) updateData.preventive_actions = body.preventive_actions;
    if (body.meter_reading !== undefined) updateData.meter_reading = body.meter_reading;
    if (body.meter_unit !== undefined) updateData.meter_unit = body.meter_unit;
    if (body.meter_exit_reading !== undefined) updateData.meter_exit_reading = body.meter_exit_reading;
    if (body.cost_center_id !== undefined) {
      const { data: currentOrder, error: currentOrderError } = await context.supabase.from('maintenance_work_orders').select('cost_center_id').eq('id', id).eq('organization_id', context.organizationId).maybeSingle();
      if (currentOrderError) throw currentOrderError;
      if (!currentOrder) return NextResponse.json({ error: 'No se encontró la orden de trabajo' }, { status: 404 });
      const nextCostCenterId = body.cost_center_id || null;
      if (nextCostCenterId !== (currentOrder.cost_center_id || null) && await hasOpenOperationalOrder(context, id)) return NextResponse.json({ error: 'No se puede cambiar la imputación mientras exista una OC emitida o parcialmente recibida para esta OT.' }, { status: 409 });
      if (nextCostCenterId) await validateCostCenter(context, nextCostCenterId);
      updateData.cost_center_id = nextCostCenterId;
    }

    if (typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview') {
      // The isolated context gate has already checked the target database.
      // All closure-affecting fields and the audit event commit together.
      const capability = await context.supabase.rpc('motil_lifecycle_preview_ready_v2');
      if (capability.error || capability.data !== true) {
        return NextResponse.json({ error: 'La edición transaccional no está habilitada en este preview aislado.' }, { status: 503 });
      }
      const expected = Object.fromEntries([
        'status','updated_at','start_date','assigned_person_id','canonical_asset_id','meter_reading','meter_exit_reading','meter_unit',
        'timer_status','timer_start_time','actual_duration_hours','support_people',
      ].map(key => [key, currentOrderState[key] ?? null]));
      const values = Object.fromEntries(Object.entries(updateData).filter(([key]) => key !== 'updated_at'));
      const result = await context.supabase.rpc('motil_patch_work_order_preview_v2', {
        p_org: context.organizationId, p_ot: id, p_expected: expected, p_values: values,
      });
      if (result.error) {
        const messages: Record<string,string> = {
          ASSIGNMENT_PREVIEW_UNAVAILABLE:'La asignación segura no está habilitada.',
          ASSIGNMENT_ORDER_FROZEN:'La OT ya tiene ejecución o cierre y no admite reasignación.',
          ASSIGNMENT_PERSON_INVALID:'El responsable no está disponible como persona operativa activa.',
          ASSIGNMENT_SUPPORT_CONFLICT:'El responsable ya figura como apoyo o ese registro requiere revisión.',
          ASSIGNMENT_RPC_REQUIRED:'Usa la asignación autorizada de la OT.',
          ASSIGNMENT_PREIMAGE_CHANGED:'La asignación cambió. Actualiza antes de continuar.',
          LIFECYCLE_INPUT_INVALID:'Revisa los datos de la orden.',
          LIFECYCLE_ORDER_CHANGED:'La OT cambió. Vuelve a abrirla antes de guardar.',
          LIFECYCLE_STATUS_INVALID:'El estado de la OT no es válido.',
          LIFECYCLE_BACKWARD_TRANSITION:'Una OT en curso no puede volver a planificación. Usa el cierre o solicita revisión.',
          LIFECYCLE_TIMER_ACTIVE:'Finaliza primero el cronómetro o los registros de trabajo abiertos.',
          LIFECYCLE_SUPPLY_OPEN:'Concilia los materiales y órdenes de compra pendientes antes de anular o cambiar la imputación.',
          LIFECYCLE_PLANNING_FROZEN:'No se puede cambiar la planificación de una OT en ejecución.',
          LIFECYCLE_EMERGENCY_FIXED:'Una OTe conserva su tipo y prioridad crítica.',
          LIFECYCLE_ASSIGNEE_INVALID:'El responsable no es válido o ya está registrado como apoyo.',
          LIFECYCLE_COST_CENTER_INVALID:'Selecciona un centro de costo activo de esta organización.',
          LIFECYCLE_DURATION_INVALID:'Indica horas reales válidas sin reducir el tiempo registrado por el cronómetro.',
          LIFECYCLE_METER_INVALID:'Revisa las lecturas y la unidad del horómetro.',
          CLOSE_ACTOR_DENIED:'No tienes autorización para modificar esta OT.',
          CLOSE_WORKSHOP_DENIED:'La OT o el responsable está fuera de tu faena.',
          CLOSE_ORDER_SCOPE_DENIED:'La OT no pertenece al registro operativo de esta organización.',
          CLOSE_ORDER_NOT_IN_PROGRESS:'La OT ya no está disponible para modificaciones.',
          CLOSE_ATOMIC_RPC_REQUIRED:'Completa la OT desde Cierre de órdenes de trabajo.',
          START_OTHER_TIMER_RUNNING:'Primero pausa la otra OT e indica el motivo antes de iniciar.',
          START_ASSET_REQUIRED:'Vincula un equipo antes de iniciar.',
          START_ASSIGNEE_REQUIRED:'Asigna un responsable antes de iniciar.',
          START_SCHEDULE_REQUIRED:'Programa la ejecución antes de iniciar.',
        };
        const code=String(result.error.message||'');
        if(Object.hasOwn(messages,code))return NextResponse.json({error:messages[code],code},{status:code==='ASSIGNMENT_PREVIEW_UNAVAILABLE'?503:result.error.code==='42501'?403:result.error.code==='22023'?400:409});
        return NextResponse.json({error:'No se pudo confirmar si la OT fue actualizada. Recarga antes de reintentar.'},{status:503});
      }
      const saved=result.data;
      if(!saved || saved.id!==id)return NextResponse.json({error:'No se pudo confirmar si la OT fue actualizada. Recarga antes de reintentar.'},{status:503});
      // The RPC result is proof of the committed mutation. A subsequent
      // optional read must not misreport a successful write as failed.
      try {
        const [asset,costSummary]=await Promise.all([loadCanonicalAsset(context,saved.canonical_asset_id||null),loadCostSummary(context,id)]);
        return NextResponse.json({data:mapWorkOrder(saved,asset,costSummary)});
      } catch {
        return NextResponse.json({data:mapWorkOrder(saved,null),warning:'OT actualizada; recarga para ver los indicadores.'});
      }
    }

    const { data, error } = await constrainMeterWrite(
      scopedUpdate(updateData),
    ).select('*').maybeSingle();
    if (error?.code==='55000' && ['START_ASSET_REQUIRED','START_ASSIGNEE_REQUIRED','START_SCHEDULE_REQUIRED','START_OTHER_TIMER_RUNNING'].includes(error.message)) {
      const message=error.message==='START_OTHER_TIMER_RUNNING'?'Primero pausa la otra OT e indica el motivo antes de iniciar.':'La OT cambió y ya no está preparada para ejecución. Actualiza antes de iniciar.';
      return NextResponse.json({error:message},{status:409});
    }
    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'La OT cambió. Vuelve a abrirla antes de guardar.' }, { status: 409 });
    const changedFields = ['title','description','work_type','priority','scheduled_date','status']
      .filter((key) => updateData[key] !== undefined);
    if (changedFields.length > 0) {
      const { error: eventError } = await context.supabase.from('work_order_events').insert({
        organization_id: context.organizationId,
        work_order_id: id,
        canonical_asset_id: data.canonical_asset_id || null,
        event_type: body.status === 'cancelled' ? 'work_order_cancelled' : 'work_order_updated',
        event_at: new Date().toISOString(),
        actor_id: context.authUserId,
        source_table: 'maintenance_work_orders',
        source_record_id: id,
        summary: body.status === 'cancelled' ? 'Orden anulada por usuario autorizado' : 'Orden actualizada por usuario autorizado',
        payload: { changed_fields: changedFields },
      });
      if (eventError) throw eventError;
    }
    const [asset, costSummary] = await Promise.all([loadCanonicalAsset(context, data.canonical_asset_id || null), loadCostSummary(context, id)]);
    return NextResponse.json({ data: mapWorkOrder(data, asset, costSummary) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar la orden de trabajo';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;
  try {
    const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, id);
    if (!guard.ok) return NextResponse.json({ error: guard.error, record_scope: guard.scope }, { status: guard.status });

    if (typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview') {
      return NextResponse.json({ error: 'La eliminación física no está habilitada: anula la OT para conservar su historial y vínculos.', code: 'LIFECYCLE_DELETE_DISABLED' }, { status: 409 });
    }

    const { count, error: countError } = await context.supabase.from('work_order_events').select('*', { head: true, count: 'exact' }).eq('organization_id', context.organizationId).eq('work_order_id', id);
    if (countError) throw countError;
    if ((count || 0) > 1) return NextResponse.json({ error: 'La orden ya tiene historial y no puede eliminarse. Cancélala en su lugar.' }, { status: 409 });
    const { data: deleted, error } = await context.supabase.from('maintenance_work_orders').delete().eq('id', id).eq('organization_id', context.organizationId)
      .not('status','in','("completed","closed","cancelled","canceled")').select('id').maybeSingle();
    if (error) throw error;
    if (!deleted) return NextResponse.json({ error: 'La OT cambió de estado y no se puede eliminar.' }, { status: 409 });
    return NextResponse.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo eliminar la orden de trabajo';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}


