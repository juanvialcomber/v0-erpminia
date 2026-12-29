export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';

const CLOSED_STATUSES = new Set(['completed', 'closed', 'cancelled', 'canceled']);

function normalizeStatus(value: unknown) {
  return String(value || '').trim().toLowerCase();
}

async function resolvePerson(context: Extract<Awaited<ReturnType<typeof getOrganizationContext>>, { ok: true }>) {
  if (!context.userEmail) return null;
  const { data } = await context.supabase
    .from('people')
    .select('id, full_name, email, role_title, employment_status')
    .eq('organization_id', context.organizationId)
    .ilike('email', context.userEmail)
    .eq('employment_status','active')
    .limit(2);
  return data?.length === 1 ? data[0] : null;
}

async function getAssignedWorkOrder(context: Extract<Awaited<ReturnType<typeof getOrganizationContext>>, { ok: true }>, personId: string, workOrderId: string) {
  const { data, error } = await context.supabase
    .from('maintenance_work_orders')
    .select('id, organization_id, work_order_number, title, description, status, priority, scheduled_date, start_date, planned_duration_hours, actual_duration_hours, canonical_asset_id, assigned_person_id, assigned_to_name')
    .eq('id', workOrderId)
    .eq('organization_id', context.organizationId)
    .eq('assigned_person_id', personId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const person = await resolvePerson(context);
  if (!person) {
    return NextResponse.json({
      person: null,
      workOrders: [],
      message: 'Tu usuario todavía no está vinculado a una persona por email en esta organización.',
      source: 'canonical',
    });
  }

  const { data: workOrders, error } = await context.supabase
    .from('maintenance_work_orders')
    .select('id, work_order_number, title, description, status, priority, scheduled_date, start_date, planned_duration_hours, actual_duration_hours, canonical_asset_id, assigned_person_id, assigned_to_name')
    .eq('organization_id', context.organizationId)
    .eq('assigned_person_id', person.id)
    .order('scheduled_date', { ascending: true, nullsFirst: false })
    .limit(100);

  if (error) return NextResponse.json({ error: 'No se pudieron cargar tus órdenes de trabajo.' }, { status: 500 });

  const activeOrders = (workOrders || []).filter((row: any) => !CLOSED_STATUSES.has(normalizeStatus(row.status)));
  const orderIds = activeOrders.map((row: any) => row.id);
  const assetIds = Array.from(new Set(activeOrders.map((row: any) => row.canonical_asset_id).filter(Boolean))) as string[];

  const [assetsResult, eventsResult, laborResult, partsResult] = await Promise.all([
    assetIds.length > 0
      ? context.supabase.from('maintenance_assets').select('id, asset_code, asset_name, location, criticality').eq('organization_id', context.organizationId).in('id', assetIds)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length > 0
      ? context.supabase.from('work_order_events').select('id, work_order_id, event_type, event_at, summary, actor_name').eq('organization_id', context.organizationId).in('work_order_id', orderIds).order('event_at', { ascending: false }).limit(100)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length > 0
      ? context.supabase.from('work_order_labor_entries').select('id, work_order_id, started_at, ended_at, hours, notes').eq('organization_id', context.organizationId).eq('technician_id', person.id).in('work_order_id', orderIds).order('started_at', { ascending: false }).limit(100)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length > 0
      ? context.supabase.from('work_order_parts').select('id, work_order_id, quantity_requested, quantity_issued, quantity_installed, quantity_returned, status').eq('organization_id', context.organizationId).in('work_order_id', orderIds).limit(500)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (assetsResult.error || eventsResult.error || laborResult.error || partsResult.error) {
    return NextResponse.json({ error: 'No se pudo completar la vista de terreno.' }, { status: 500 });
  }

  return NextResponse.json({
    person,
    workOrders: activeOrders,
    assets: assetsResult.data || [],
    events: eventsResult.data || [],
    labor: laborResult.data || [],
    parts: partsResult.data || [],
    source: 'canonical',
  });
}

export async function POST(request: NextRequest) {
  if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)){const result=atomicCloseUnavailable();return NextResponse.json(result.body,{status:result.status});}
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const person = await resolvePerson(context);
  if (!person) return NextResponse.json({ error: 'Tu usuario no está vinculado a una persona por email.' }, { status: 400 });

  const body = await request.json().catch(() => null);
  const action = typeof body?.action === 'string' ? body.action : '';
  const workOrderId = typeof body?.workOrderId === 'string' ? body.workOrderId : '';
  if (!workOrderId || !['start', 'note', 'labor'].includes(action)) {
    return NextResponse.json({ error: 'Acción de terreno inválida.' }, { status: 400 });
  }

  const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, workOrderId);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const execution = await requireAssignedMaintenanceExecution(context, workOrderId);
  if (!execution.ok) return execution.response;
  if (execution.personId !== person.id) return NextResponse.json({ error: 'Identidad operativa no verificable.' }, { status: 403 });
  const workOrder = await getAssignedWorkOrder(context, person.id, workOrderId);
  if (!workOrder || CLOSED_STATUSES.has(normalizeStatus(workOrder.status))) {
    return NextResponse.json({ error: 'La OT no está asignada a tu persona o ya está cerrada.' }, { status: 403 });
  }

  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (action === 'note' && !note) return NextResponse.json({ error: 'Escribe una nota de terreno.' }, { status: 400 });
  let startedAt: string | null = null;
  let endedAt: string | null = null;
  if (action === 'labor') {
    if (!workOrder.canonical_asset_id) return NextResponse.json({ error: 'La OT no tiene un equipo canónico asociado para registrar mano de obra.' }, { status: 400 });
    const start = new Date(typeof body?.startedAt === 'string' ? body.startedAt : '');
    const end = new Date(typeof body?.endedAt === 'string' ? body.endedAt : '');
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start || end.getTime()-start.getTime()>24*3_600_000) {
      return NextResponse.json({ error: 'Ingresa un intervalo válido, mayor a 0 y menor o igual a 24 horas.' }, { status: 400 });
    }
    startedAt = start.toISOString();
    endedAt = end.toISOString();
  }
  const {data,error}=await context.supabase.rpc('motil_field_action_preview_v2',{
    p_org:context.organizationId,p_ot:workOrderId,p_person:person.id,p_action:action,
    p_expected_status:workOrder.status,p_note:note||null,p_started_at:startedAt,p_ended_at:endedAt,
  });
  if(error?.code==='55000'){
    const admissionErrors:Record<string,string>={
      START_ASSET_REQUIRED:'Vincula el activo canónico antes de iniciar.',
      START_ASSIGNEE_REQUIRED:'Asigna un responsable antes de iniciar.',
      START_SCHEDULE_REQUIRED:'Programa una fecha de ejecución antes de iniciar.',
      START_OTHER_TIMER_RUNNING:'Primero pausa la otra OT e indica el motivo antes de iniciar.',
    };
    if(admissionErrors[error.message]) return NextResponse.json({error:admissionErrors[error.message]},{status:409});
  }
  if(error) return NextResponse.json({error:error.code==='42501'?'Identidad operativa no verificable.':error.code==='55000'?'La OT cambió. Actualiza antes de continuar.':error.code==='22023'?'Acción de terreno inválida.':'No se pudo registrar la acción de terreno.'},
    {status:error.code==='42501'?403:error.code==='55000'?409:error.code==='22023'?400:500});
  if(!data||data.ok!==true) return NextResponse.json({error:'No se pudo comprobar el resultado de la acción.'},{status:500});
  return NextResponse.json(data);
}
