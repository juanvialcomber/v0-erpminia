export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { canSignTechnicianCloseHandoff } from '@/lib/maintenance/work-order-close-delegation';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { canBypassAssignedMaintenanceExecution, requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';

async function canWriteWaste(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, workOrderId: string) {
  const level = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
  if (canBypassAssignedMaintenanceExecution(context, level)) return true;
  const execution = await requireAssignedMaintenanceExecution(context, workOrderId);
  return execution.ok;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;

  try {
    const { data: order } = await context.supabase
      .from('maintenance_work_orders')
      .select('id,created_by,status')
      .eq('organization_id', context.organizationId)
      .eq('id', id)
      .maybeSingle();
    if (!order) return NextResponse.json({ error: 'No se encontró la OT' }, { status: 404 });

    const level = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
    const execution = await requireAssignedMaintenanceExecution(context, id);
    const delegated = order.status === 'in_progress' && await canSignTechnicianCloseHandoff(context, id);
    if (level !== 'ED' && level !== 'LEC' && !execution.ok && !delegated) {
      return NextResponse.json({ error: 'No tienes acceso a los residuos de esta OT.' }, { status: 403 });
    }

    const { data, error } = await context.supabase
      .from('maintenance_waste_records')
      .select('*')
      .eq('organization_id', context.organizationId)
      .eq('work_order_id', id)
      .order('generated_at', { ascending: false });
    if (error) throw error;

    return NextResponse.json({
      data: data || [],
      canEdit: Boolean(order.created_by) && ['open','assigned','pending','planned','in_progress','paused','completed','closed'].includes(order.status) && (canBypassAssignedMaintenanceExecution(context, level) || execution.ok),
      canAdd: Boolean(order.created_by) && ['open','assigned','pending','planned','in_progress','paused'].includes(order.status) && (canBypassAssignedMaintenanceExecution(context, level) || execution.ok || delegated),
      complianceCertified: false,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'No se pudieron cargar los residuos.' }, { status: 500 });
  }
}

async function mutateWaste(request:NextRequest,params:Promise<{id:string}>,mode:'generate'|'logistics'){
  if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)){const result=atomicCloseUnavailable();return NextResponse.json(result.body,{status:result.status});}
  const context=await getOrganizationContext(request);if(!context.ok)return context.response;
  const {id}=await params;
  try {
    const guard=await requireOperationalMaintenanceWorkOrder(context.supabase,context.organizationId,id);
    if(!guard.ok)return NextResponse.json({error:guard.error,record_scope:guard.scope},{status:guard.status});
    const baseWrite=await canWriteWaste(context,id);
    const delegated=mode==='generate'&&!baseWrite&&await canSignTechnicianCloseHandoff(context,id);
    if(!baseWrite&&!delegated)return NextResponse.json({error:'No autorizado para modificar residuos en esta OT.'},{status:403});
    const body=await request.json().catch(()=>null);
    if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Solicitud inválida.'},{status:400});
    const rpc=mode==='generate'?'motil_record_standalone_waste_v2':'motil_update_waste_logistics_v2';
    const {data,error}=await context.supabase.rpc(rpc,{p_org:context.organizationId,p_ot:id,p_input:body});
    if(error){const known:Record<string,string>={CLOSE_WASTE_STATUS_REGRESSION:'El estado del residuo no puede retroceder.',CLOSE_WASTE_STORAGE_REQUIRED:'Registra la ubicación de almacenamiento antes de continuar.',CLOSE_WASTE_DESTINATION_REQUIRED:'Registra el destino del retiro antes de continuar.'};if(known[error.message])return NextResponse.json({error:known[error.message],code:error.message},{status:error.code==='22023'?400:409});const result=atomicWriterError(error);return NextResponse.json(result.body,{status:result.status});}
    if(!data?.data?.id||data.data.work_order_id!==id||data.data.organization_id!==context.organizationId||data.complianceCertified!==false)return NextResponse.json({error:'No se pudo confirmar el registro de residuo. Actualiza la OT antes de reintentar.'},{status:503});
    return NextResponse.json(data,{status:mode==='generate'?201:200});
  }catch{return NextResponse.json({error:'No se pudo confirmar el registro de residuo. Actualiza la OT antes de reintentar.'},{status:503});}
}
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){return mutateWaste(request,params,'generate');}
export async function PATCH(request:NextRequest,{params}:{params:Promise<{id:string}>}){return mutateWaste(request,params,'logistics');}
