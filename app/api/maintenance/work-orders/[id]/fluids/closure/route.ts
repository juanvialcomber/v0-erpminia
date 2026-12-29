export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { canSignDelegatedClosure } from '@/lib/maintenance/work-order-close-delegation';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';

type ClosurePayload = {
  fluids_used?: boolean;
  waste_status?: 'linked' | 'none_recovered' | 'not_applicable';
  note?: string | null;
  post_close_correction?: boolean;
};

async function readClosureEvidence(context: Awaited<ReturnType<typeof getOrganizationContext>>, workOrderId: string) {
  if (!context.ok) return null;

  const [{ data: usages, error: usageError }, { data: events, error: eventError }] = await Promise.all([
    context.supabase
      .from('maintenance_fluid_usage_records')
      .select('id,fluid_name,quantity_liters,total_cost,cost_state,warehouse_code,used_at,created_by')
      .eq('organization_id', context.organizationId)
      .eq('work_order_id', workOrderId)
      .order('used_at', { ascending: true }),
    context.supabase
      .from('work_order_events')
      .select('id,event_type,event_at,actor_id,actor_name,payload,created_at')
      .eq('organization_id', context.organizationId)
      .eq('work_order_id', workOrderId)
      .in('event_type', ['waste_generated', 'fluid_closure_declared'])
      .order('event_at', { ascending: false })
      .limit(500),
  ]);
  if (usageError) throw usageError;
  if (eventError) throw eventError;

  const declaration = (events || []).find((event) => event.event_type === 'fluid_closure_declared') || null;
  const wasteEvents = (events || []).filter(
    (event) => event.event_type === 'waste_generated' && Boolean((event.payload as any)?.source_fluid_usage_id),
  );
  const linkedUsageIds = new Set(wasteEvents.map((event) => String((event.payload as any)?.source_fluid_usage_id || '')));
  const usageRows = (usages || []).map((usage) => ({
    ...usage,
    linked_waste: linkedUsageIds.has(String(usage.id)),
  }));

  return {
    declaration,
    usages: usageRows,
    usageCount: usageRows.length,
    linkedWasteCount: usageRows.filter((usage) => usage.linked_waste).length,
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;

  const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, id);
  if (!guard.ok) return NextResponse.json({ error: guard.error, record_scope: guard.scope }, { status: guard.status });

  const assigned = await requireAssignedMaintenanceExecution(context, id);
  if (!assigned.ok) {
    const accessLevel = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
    if (accessLevel !== 'ED' && !(await canSignDelegatedClosure(context, id))) return assigned.response;
  }

  try {
    const evidence = await readClosureEvidence(context, id);
    const delegated = !assigned.ok && await canSignDelegatedClosure(context, id);
    return NextResponse.json({ ...evidence, canDeclare: assigned.ok || delegated, delegated });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'No se pudo cargar la declaración de fluidos.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)){
    const result=atomicCloseUnavailable();return NextResponse.json(result.body,{status:result.status});
  }
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const {id}=await params;
  const guard=await requireOperationalMaintenanceWorkOrder(context.supabase,context.organizationId,id);
  if(!guard.ok)return NextResponse.json({error:guard.error,record_scope:guard.scope},{status:guard.status});
  const assigned = await requireAssignedMaintenanceExecution(context, id);
  const delegated = !assigned.ok && await canSignDelegatedClosure(context, id);
  if (!assigned.ok && !delegated) return assigned.response;
  const body=(await request.json().catch(()=>null)) as ClosurePayload|null;
  if(!body||typeof body.fluids_used !== 'boolean'||!body.waste_status||!['linked','none_recovered','not_applicable'].includes(body.waste_status)
    ||(body.note!==undefined&&body.note!==null&&typeof body.note!=='string')||
    (body.post_close_correction!==undefined&&typeof body.post_close_correction!=='boolean'))
    return NextResponse.json({error:'Confirma los fluidos y residuos de esta OT.'},{status:400});
  try {
    const {data,error}=await context.supabase.rpc('motil_declare_fluid_closure_v2',{
      p_org:context.organizationId,p_ot:id,p_fluids_used:body.fluids_used,p_waste_status:body.waste_status,
      p_note:body.note??null,p_post_close_correction:body.post_close_correction===true,
    });
    if(error){const result=atomicWriterError(error);return NextResponse.json(result.body,{status:result.status});}
    if(!data?.declaration?.id)return NextResponse.json({error:'No se pudo confirmar la declaración. Actualiza la OT.'},{status:503});
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({error:'No se pudo confirmar la declaración. Actualiza la OT.'},{status:503});
  }
}
