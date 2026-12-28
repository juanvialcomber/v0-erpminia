export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { canSignDelegatedClosure } from '@/lib/maintenance/work-order-close-delegation';
import {
  atomicClosePreviewAllowed, atomicCloseUnavailable, atomicCloseUnknown,
  parseAtomicCloseRequest, executeAtomicClose,
} from '@/lib/maintenance/atomic-close-api.mjs';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (process.env.VERCEL_ENV === 'production') {
    const context = await getOrganizationContext(request);
    if (!context.ok) return context.response;
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body.request_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.request_id))
      return NextResponse.json({error:'Solicitud de cierre inválida.',retryable:false},{status:400});
    const assigned = await requireAssignedMaintenanceExecution(context, id);
    if (!assigned.ok) return assigned.response;
    const { data, error } = await context.supabase.rpc('motil_assigned_technical_close_v1', {
      p_organization_id: context.organizationId, p_work_order_id: id,
      p_actor_id: context.userId, p_request_id: body.request_id,
    });
    if (error) {
      if (error.code === '42501') return NextResponse.json({error:'No tienes autorización para cerrar esta OT.',retryable:false},{status:403});
      if (error.code === 'P0002') return NextResponse.json({error:'No se encontró la OT.',retryable:false},{status:404});
      if (error.code === '55000') return NextResponse.json({error:'La OT cambió de estado. Actualiza la ficha.',retryable:false},{status:409});
      return NextResponse.json({error:'No se pudo confirmar el cierre. Reintenta con la misma solicitud.',retryable:true},{status:503});
    }
    if (!data || data.order_id !== id || data.request_id !== body.request_id || !/^\d+$/.test(String(data.event_id)))
      return NextResponse.json({error:'No se pudo confirmar el cierre. Reintenta con la misma solicitud.',retryable:true},{status:503});
    return NextResponse.json({data:{id,status:'completed'},receipt:data});
  }
  // The shared Vercel preview can point to production. Fail before even creating
  // the service-role client when a dedicated target has not been verified.
  if (!atomicClosePreviewAllowed(process.env)) {
    const rejected=atomicCloseUnavailable();
    return NextResponse.json(rejected.body,{status:rejected.status});
  }
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;
  const parsed=parseAtomicCloseRequest(await request.json().catch(()=>null),context.organizationId,id);
  if (!parsed.ok) return NextResponse.json(parsed.body,{status:parsed.status});
  try {
    const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, id);
    if (!guard.ok) return NextResponse.json({ error: guard.error, record_scope: guard.scope, retryable:false }, { status: guard.status });
    const {data:order,error}=await context.supabase.from('maintenance_work_orders').select('status')
      .eq('organization_id',context.organizationId).eq('id',id).maybeSingle();
    if (error) throw error;
    if (!order) return NextResponse.json({error:'No se encontró la OT.',retryable:false},{status:404});
    // Initial requests preserve the existing assignment/delegation and workshop
    // policy. A completed order only permits a receipt retry, authenticated and
    // bound to the same actor, order, request and tenant inside the locked RPC.
    if (order.status!=='completed') {
      const executionAccess = await requireAssignedMaintenanceExecution(context, id);
      const delegated = !executionAccess.ok && await canSignDelegatedClosure(context, id);
      if (!executionAccess.ok && !delegated) return executionAccess.response;
    }
    const result=await executeAtomicClose(
      async (name:string,args?:Record<string,unknown>)=>await context.supabase.rpc(name,args),
      parsed,
    );
    return NextResponse.json(result.body,{status:result.status});
  } catch {
    const result=atomicCloseUnknown();
    return NextResponse.json(result.body,{status:result.status});
  }
}
