import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { findOtherRunningWorkOrder } from '@/lib/maintenance/other-running-work-order';
import { isStaleWorkOrderTimer, parseTimerRecoveryTimestamp } from '@/lib/maintenance/work-order-terrain-input.mjs';
import { resolveWorkshopHeadScope, workshopHeadCanAccessOrder } from '@/lib/maintenance/workshop-site-scope';

const TIMER_ACTIONS = new Set(['play', 'pause', 'resume', 'terminate', 'recover_stale']);

function timerErrorResponse(error: { code?: string; message?: string } | null | undefined) {
  if (error?.code === 'P0002') return NextResponse.json({ ok: false, error: 'WO not found' }, { status: 404 });
  if (error?.code === '22023') return NextResponse.json({ ok: false, error: error.message || 'Invalid action' }, { status: 400 });
  if (error?.code === '42501') return NextResponse.json({ ok: false, error: 'No tienes autorización para cambiar este cronómetro.' }, { status: 403 });
  if (error?.message === 'TIMER_RECOVERY_REQUIRED') return NextResponse.json({ ok: false, error: 'Confirma la fecha y hora real de pausa para no acumular horas que no se trabajaron.' }, { status: 409 });
  if (error?.message === 'TIMER_ORDER_NOT_ACTIVE') return NextResponse.json({ ok: false, error: 'La OT no está disponible para registrar tiempo.' }, { status: 409 });
  if (error?.code === '55000') return NextResponse.json({ ok: false, error: error.message || 'Invalid timer transition' }, { status: 409 });
  if (error?.code === '23505') return NextResponse.json({ ok: false, error: 'Ya existe otra OT registrando tiempo para esta persona. Pausa la OT actual antes de continuar.' }, { status: 409 });
  return NextResponse.json({ ok: false, error: error?.message || 'Internal server error' }, { status: 500 });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const previewAllowed = atomicClosePreviewAllowed(process.env);
  if (process.env.VERCEL_ENV !== 'production' && !previewAllowed) { const result=atomicCloseUnavailable(); return NextResponse.json(result.body,{status:result.status}); }
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const { id: workOrderId } = await params;
  const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, workOrderId);
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error, record_scope: guard.scope }, { status: guard.status });

  const accessLevel = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
  const executionAccess = await requireAssignedMaintenanceExecution(context, workOrderId);
  if ((accessLevel !== 'ED' || context.role === 'tecnico') && !executionAccess.ok) return executionAccess.response;

  const body = (await request.json().catch(() => null)) as { action?: string; notes?: string | null; expectedStart?: string; stoppedAt?: string } | null;
  const action = String(body?.action || '');
  const notes = body?.notes?.trim() || (action === 'pause' ? 'Pausa registrada' : null);
  if (!TIMER_ACTIONS.has(action)) return NextResponse.json({ ok: false, error: 'Invalid action' }, { status: 400 });
  if (process.env.VERCEL_ENV === 'production') {
    // Production write is confined to the assigned mechanic. Authorization is
    // checked again under the order lock inside the database function.
    if (!executionAccess.ok) return executionAccess.response;
    if (action === 'recover_stale') return NextResponse.json({ ok: false, error: 'La corrección histórica aún no está habilitada.' }, { status: 503 });
    const { data, error } = await context.supabase.rpc('motil_assigned_timer_action_v1', {
      p_organization_id: context.organizationId, p_work_order_id: workOrderId,
      p_action: action, p_actor_id: context.userId,
      p_actor_name: context.userName || context.userEmail || null, p_notes: notes,
    });
    if (error) return timerErrorResponse(error);
    return NextResponse.json(data);
  }
  // Only the isolated preview may use the MB-11 candidate. A missing
  // capability must not silently fall through to the legacy timer writer.
  if (process.env.VERCEL_ENV === 'preview') {
    const capability = await context.supabase.rpc('motil_timer_writer_preview_ready_v1');
    if (capability.error || capability.data !== true) {
      return NextResponse.json({ ok: false, error: 'El cronómetro no está habilitado en este preview aislado.' }, { status: 503 });
    }
  }

  if (action === 'recover_stale') {
    const expectedStart = parseTimerRecoveryTimestamp(body?.expectedStart);
    const stoppedAt = parseTimerRecoveryTimestamp(body?.stoppedAt);
    if (!expectedStart || !stoppedAt || !notes || notes.length < 5 || notes.length > 500) {
      return NextResponse.json({ ok: false, error: 'Indica la fecha, hora real y el motivo de la pausa.' }, { status: 400 });
    }
    const workshop = await resolveWorkshopHeadScope(context);
    if (workshop.isWorkshopHead) {
      const { data: order, error: scopeError } = await context.supabase.from('maintenance_work_orders')
        .select('workshop_site, assigned_person_id').eq('organization_id', context.organizationId).eq('id', workOrderId).maybeSingle();
      if (scopeError) return timerErrorResponse(scopeError);
      if (!order || !workshopHeadCanAccessOrder(workshop, order)) {
        return NextResponse.json({ ok: false, error: 'OT fuera de tu faena.' }, { status: 403 });
      }
    }
    const { data, error } = await context.supabase.rpc('reconcile_stale_work_order_timer', {
      p_organization_id: context.organizationId,
      p_work_order_id: workOrderId,
      p_expected_start: expectedStart,
      p_stopped_at: stoppedAt,
      p_actor_id: context.userId,
      p_actor_name: context.userName || context.userEmail || null,
      p_notes: notes,
    });
    if (error?.code === 'PGRST202') return NextResponse.json({ ok: false, error: 'La corrección histórica de cronómetros aún no está habilitada.' }, { status: 503 });
    if (error) return timerErrorResponse(error);
    return NextResponse.json(data);
  }

  if (action === 'pause' && !notes) {
    return NextResponse.json({ ok: false, error: 'Debes indicar por qué pausas la orden de trabajo.' }, { status: 400 });
  }

  if (action === 'pause' || action === 'terminate') {
    const { data: timer, error } = await context.supabase.from('maintenance_work_orders')
      .select('timer_status,timer_start_time').eq('organization_id', context.organizationId).eq('id', workOrderId).maybeSingle();
    if (error) return timerErrorResponse(error);
    if (timer?.timer_status === 'running' && isStaleWorkOrderTimer(timer.timer_start_time)) {
      return NextResponse.json({ ok: false, error: 'Confirma la fecha y hora real de pausa para no acumular horas que no se trabajaron.' }, { status: 409 });
    }
  }

  if (action === 'play' || action === 'resume') {
    try {
      const other = await findOtherRunningWorkOrder(context, workOrderId);
      if (other) {
        return NextResponse.json({
          ok: false,
          error: 'Primero pausa ' + (other.work_order_number || 'la otra OT') + ' e indica el motivo antes de iniciar esta orden.',
          concurrentWorkOrderId: other.id,
          concurrentTimerStartedAt: other.timer_start_time,
        }, { status: 409 });
      }
    } catch (cause) {
      console.error('[maintenance/work-order-timer:conflict]', cause);
      return NextResponse.json({ ok: false, error: 'No se pudo verificar si tienes otra OT en ejecución.' }, { status: 503 });
    }
  }

  const { data, error } = await context.supabase.rpc('update_work_order_timer', {
    p_organization_id: context.organizationId,
    p_work_order_id: workOrderId,
    p_action: action,
    p_actor_id: context.userId,
    p_actor_name: context.userName || context.userEmail || null,
    p_notes: notes,
  });

  if (error) return timerErrorResponse(error);
  return NextResponse.json(data);
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const { id: workOrderId } = await params;
  const accessLevel = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
  const assignedExecution = await requireAssignedMaintenanceExecution(context, workOrderId);
  const canReadModule = accessLevel === 'ED' || accessLevel === 'LEC';
  if (!canReadModule && !assignedExecution.ok) return assignedExecution.response;

  const { data: workOrder, error } = await context.supabase
    .from('maintenance_work_orders')
    .select('id, timer_status, timer_start_time, total_timer_seconds, total_timer_minutes, created_by,status')
    .eq('id', workOrderId)
    .eq('organization_id', context.organizationId)
    .maybeSingle();

  if (error) return NextResponse.json({ ok: false, error: error.message || 'No se pudo cargar el temporizador' }, { status: 500 });
  if (!workOrder) return NextResponse.json({ ok: false, error: 'WO not found' }, { status: 404 });

  const { data: timeline, error: timelineError } = await context.supabase
    .from('work_order_events')
    .select('id,event_type,event_at,actor_name,summary,payload')
    .eq('organization_id', context.organizationId)
    .eq('work_order_id', workOrderId)
    .like('event_type', 'timer_%')
    .order('event_at', { ascending: false })
    .limit(10);

  if (timelineError) return NextResponse.json({ ok: false, error: timelineError.message || 'No se pudo cargar el historial del temporizador' }, { status: 500 });

  const totalSeconds = Math.max(Number(workOrder.total_timer_seconds || 0), Number(workOrder.total_timer_minutes || 0) * 60);
  const totalMinutes = Math.floor(totalSeconds / 60);
  const operationalActive = Boolean(workOrder.created_by) && ['open','assigned','pending','planned','in_progress','paused'].includes(String(workOrder.status || '').toLowerCase());
  return NextResponse.json({
    ok: true,
    directCloseEnabled: process.env.VERCEL_ENV === 'production',
    canEdit: operationalActive && (assignedExecution.ok || (accessLevel === 'ED' && context.role !== 'tecnico')),
    // Do not use the broader editing grant as proof of production execution.
    // POST rechecks this same assigned-person guard and the writer checks it under lock.
    canExecuteAssignedTimer: operationalActive && assignedExecution.ok,
    record_scope: workOrder.created_by ? 'operational' : 'historical',
    current: {
      timer_status: workOrder.timer_status || 'idle',
      timer_start_time: workOrder.timer_start_time || null,
      total_seconds: totalSeconds,
      total_minutes: totalMinutes,
      total_hours: Math.round((totalSeconds / 3600) * 1000) / 1000,
    },
    timeline: timeline || [],
  });
}
