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
