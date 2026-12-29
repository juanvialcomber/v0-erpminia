export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { RECONCILIATION_EVENTS, technicalCloseState } from '@/lib/maintenance/technical-close-reconciliation.mjs';

const forbidden = () => NextResponse.json({ error: 'Solo el jefe de mantención autorizado puede ver la bandeja de conciliación.' }, { status: 403 });

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    const [{ data: personRows, error: personError }, { data: roleRows, error: roleError }] = await Promise.all([
      context.supabase.from('people').select('id').eq('organization_id', context.organizationId)
        .eq('profile_id', context.userId).eq('employment_status', 'active').limit(2),
      context.supabase.from('user_roles').select('user_id').eq('organization_id', context.organizationId)
        .eq('user_id', context.userId).eq('role', 'jefe_mantencion').limit(1),
    ]);
    if (personError || roleError) throw personError || roleError;
    if (!Array.isArray(personRows) || personRows.length !== 1 || !roleRows?.length) return forbidden();

    // Latest close per OT from recent close events (MOTIL source of truth).
    const { data: closeEvents, error: closeError } = await context.supabase
      .from('work_order_events').select('id,work_order_id,event_at,actor_id,payload')
      .eq('organization_id', context.organizationId).eq('event_type', 'work_order_closed')
      .order('id', { ascending: false }).limit(1500);
    if (closeError) throw closeError;

    const latestByWo = new Map<string, any>();
    const previousByWo = new Map<string, any>();
    for (const ev of closeEvents || []) {
      if (!ev.work_order_id) continue;
      const key = String(ev.work_order_id);
      if (!latestByWo.has(key)) latestByWo.set(key, ev);
      else if (!previousByWo.has(key)) previousByWo.set(key, ev);
    }
    const technicalCandidates = [...latestByWo.entries()]
      .filter(([, ev]) => ev?.payload?.technical_close === true)
      .slice(0, 150);
    if (!technicalCandidates.length) {
      return NextResponse.json({ canReview: true, rows: [], summary: { pending: 0, readyToFinalize: 0 } });
    }

    const woIds = technicalCandidates.map(([id]) => id);
    const [{ data: orders, error: ordersError }, finalizedPages, timerPages] = await Promise.all([
      context.supabase.from('maintenance_work_orders')
        .select('id,work_order_number,title,work_type,status,closed_at,cost_center_id,canonical_asset_id,start_date,created_at')
        .eq('organization_id', context.organizationId).in('id', woIds),
      Promise.all(chunks(woIds, 100).map(chunk =>
        context.supabase.from('work_order_events').select('id,work_order_id,event_at,actor_id,payload')
          .eq('organization_id', context.organizationId).in('work_order_id', chunk)
          .eq('event_type', 'technical_close_cost_finalized').limit(1000))),
      Promise.all(chunks(woIds, 100).map(chunk =>
        context.supabase.from('work_order_events').select('id,work_order_id,event_at,actor_id,event_type,payload')
          .eq('organization_id', context.organizationId).in('work_order_id', chunk)
          .in('event_type', ['timer_pause', 'timer_terminate', 'preventive_hour_cycle_advanced', 'preventive_meter_review_required', ...RECONCILIATION_EVENTS])
          .limit(10000))),
    ]);
    if (ordersError) throw ordersError;
    for (const p of [...finalizedPages, ...timerPages]) if (p.error) throw p.error;

    const orderById = new Map((orders || []).map((o: any) => [String(o.id), o]));
    const finalizedCloseIds = new Set<string>();
    const eventsByWo = new Map<string, any[]>();
    for (const page of finalizedPages) {
      for (const ev of page.data || []) {
        const cid = String(ev.payload?.close_event_id || '');
        if (cid) finalizedCloseIds.add(cid);
      }
    }
    for (const page of timerPages) {
      for (const ev of page.data || []) {
        const key = String(ev.work_order_id);
        if (!eventsByWo.has(key)) eventsByWo.set(key, []);
        eventsByWo.get(key)!.push(ev);
      }
    }

    // Unfinalized technical closes whose OT is still completed.
    const pendingEntries = technicalCandidates.filter(([woId, close]) => {
      const order = orderById.get(woId);
      return order && order.status === 'completed' && !finalizedCloseIds.has(String(close.id));
    }).slice(0, 100);
    if (!pendingEntries.length) {
      return NextResponse.json({ canReview: true, rows: [], summary: { pending: 0, readyToFinalize: 0 } });
    }

    const pendingIds = pendingEntries.map(([id]) => id);
    const [{ data: evidenceRows, error: evError }, { data: scheduleRows, error: scError }] = await Promise.all([
      context.supabase.from('work_order_runtime_evidence').select('work_order_id,runtime_reading_id,evidence_status,recorded_at,unavailable_reason')
        .eq('organization_id', context.organizationId).in('work_order_id', pendingIds),
      context.supabase.from('preventive_maintenance_schedules').select('generated_work_order_id')
        .eq('organization_id', context.organizationId).eq('enabled', true).gt('frequency_hours', 0).in('generated_work_order_id', pendingIds),
    ]);
    if (evError || scError) throw evError || scError;

    const readingIds = [...new Set((evidenceRows || []).map((r: any) => r.runtime_reading_id).filter(Boolean))];
    const { data: readingRows, error: rdError } = readingIds.length
      ? await context.supabase.from('asset_runtime_readings').select('id,meter_hours,recorded_at').eq('organization_id', context.organizationId).in('id', readingIds)
      : { data: [], error: null };
    if (rdError) throw rdError;
    const readingById = new Map((readingRows || []).map((r: any) => [String(r.id), r]));
    const evidenceByWo = new Map((evidenceRows || []).map((r: any) => [String(r.work_order_id), r]));
    const scheduleWo = new Set((scheduleRows || []).map((s: any) => String(s.generated_work_order_id)));

    const rows = [];
    for (const [woId, close] of pendingEntries) {
      const order = orderById.get(woId) as any;
      const key = String(order.id);
      const previous = previousByWo.get(key) || null;
      const ev = evidenceByWo.get(key) as any;
      const closeMs = Date.parse(order.closed_at);
      const startMs = Math.max(Date.parse(order.start_date || order.created_at), previous ? Date.parse(previous.event_at) : -Infinity);
      const reading = ev?.runtime_reading_id ? readingById.get(String(ev.runtime_reading_id)) as any : null;
      const readingMs = reading ? Date.parse(reading.recorded_at) : NaN;
      const hasMeter = ev?.evidence_status === 'meter_reading' && Boolean(reading) &&
        Number.isFinite(readingMs) && readingMs >= startMs && readingMs <= closeMs && reading.meter_hours !== null;
      const unavailableAt = ev?.recorded_at ? Date.parse(ev.recorded_at) : NaN;
      const hasUnavailableEvidence = ev?.evidence_status === 'not_available' && Boolean(String(ev.unavailable_reason || '').trim()) &&
        unavailableAt >= startMs && unavailableAt <= closeMs;
      const state = technicalCloseState(close, previous, eventsByWo.get(key) || [], { hasMeter, pendingSchedule: scheduleWo.has(key) });
      if (!state) continue;
      const unresolvedTime = state.timeSegments.filter((s: any) => !s.decision).length;
      const needsCorrectiveMeter = ['corrective', 'correctivo'].includes(String(order.work_type || '').toLowerCase());
      const meterPending = state.pendingSchedule || Boolean(state.attachment && !state.meterValidated) ||
        Boolean(needsCorrectiveMeter && !state.meterValidated && !state.meterUnavailable && !hasUnavailableEvidence);
      const blockers: string[] = [];
      if (!order.canonical_asset_id) blockers.push('Sin activo canónico');
      if (!order.cost_center_id) blockers.push('Falta centro de costo');
      if (meterPending) blockers.push('Horómetro pendiente');
      if (unresolvedTime > 0) blockers.push(`${unresolvedTime} tramo(s) de tiempo por revisar`);
      rows.push({
        id: order.id,
        workOrderNumber: order.work_order_number,
        title: order.title,
        workType: order.work_type,
        closedAt: order.closed_at,
        closeEventId: state.closeEventId,
        meterValidated: state.meterValidated,
        meterUnavailable: state.meterUnavailable,
        costCenterAssigned: Boolean(order.cost_center_id),
        unresolvedTime,
        blockers,
        readyToFinalize: blockers.length === 0,
        href: `/dashboard/mantenimiento/ordenes-trabajo/${order.id}`,
      });
    }
    rows.sort((a, b) => String(a.closedAt || '').localeCompare(String(b.closedAt || '')));
    return NextResponse.json({
      canReview: true,
      rows,
      summary: { pending: rows.length, readyToFinalize: rows.filter(r => r.readyToFinalize).length },
    });
  } catch {
    return NextResponse.json({ error: 'No se pudo cargar la bandeja de conciliación.' }, { status: 500 });
  }
}
