export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { canSignTechnicianCloseHandoff } from '@/lib/maintenance/work-order-close-delegation';
import { requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;

  const level = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
  const execution = await requireAssignedMaintenanceExecution(context, id);
  if (level !== 'ED' && level !== 'LEC' && !execution.ok && !(await canSignTechnicianCloseHandoff(context, id))) {
    return NextResponse.json({ error: 'Sin acceso al uso de fluidos de esta OT.' }, { status: 403 });
  }

  const { data, error } = await context.supabase
    .from('maintenance_fluid_usage_records')
    .select('*')
    .eq('organization_id', context.organizationId)
    .eq('work_order_id', id)
    .order('used_at', { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const usageRows = data || [];
  const { data: linkEvents, error: linkError } = await context.supabase
    .from('work_order_events')
    .select('source_record_id,payload')
    .eq('organization_id', context.organizationId)
    .eq('work_order_id', id)
    .eq('event_type', 'waste_generated')
    .eq('source_table', 'maintenance_waste_records')
    .limit(5000);

  if (linkError) return NextResponse.json({ error: linkError.message }, { status: 500 });
  const wasteIds = Array.from(new Set((linkEvents || []).map((row) => row.source_record_id).filter(Boolean)));
  const wasteResult = wasteIds.length
    ? await context.supabase
        .from('maintenance_waste_records')
        .select('id,waste_code,waste_name,quantity,unit,status,classification,storage_location,destination_name')
        .eq('organization_id', context.organizationId)
        .eq('work_order_id', id)
        .in('id', wasteIds)
    : { data: [], error: null };
  if (wasteResult.error) return NextResponse.json({ error: wasteResult.error.message }, { status: 500 });

  const wasteById = new Map((wasteResult.data || []).map((row) => [row.id, row]));
  const wasteByUsage = new Map<string, any>();
  for (const event of linkEvents || []) {
    const usageId = String((event.payload as any)?.source_fluid_usage_id || '');
    const waste = wasteById.get(event.source_record_id);
    if (usageId && waste) wasteByUsage.set(usageId, waste);
  }

  return NextResponse.json({
    rows: usageRows.map((row) => ({ ...row, linked_waste: wasteByUsage.get(String(row.id)) || null })),
    canEdit: execution.ok,
  });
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
  const execution = await requireAssignedMaintenanceExecution(context, id);
  if (!execution.ok) return execution.response;
  const body=await request.json().catch(()=>null);
  if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Solicitud inválida.'},{status:400});
  try {
    const {data,error}=await context.supabase.rpc('motil_record_fluid_usage_v2',{p_org:context.organizationId,p_ot:id,p_input:body});
    if(error){const result=atomicWriterError(error);return NextResponse.json(result.body,{status:result.status});}
    if(!data?.data?.id)return NextResponse.json({error:'No se pudo confirmar el registro de fluido. Revisa la OT antes de volver a intentarlo.'},{status:503});
    return NextResponse.json(data,{status:201});
  } catch {
    return NextResponse.json({error:'No se pudo confirmar el registro de fluido. Revisa la OT antes de volver a intentarlo.'},{status:503});
  }
}
