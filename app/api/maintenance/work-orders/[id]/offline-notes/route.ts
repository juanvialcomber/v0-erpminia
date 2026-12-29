import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable } from '@/lib/maintenance/atomic-close-api.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { canBypassAssignedMaintenanceExecution, requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)) { const unavailable=atomicCloseUnavailable(); return NextResponse.json(unavailable.body,{status:unavailable.status}); }
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;
  const guard = await requireOperationalMaintenanceWorkOrder(context.supabase, context.organizationId, id);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const level = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
  const assigned = await requireAssignedMaintenanceExecution(context, id);
  if (!canBypassAssignedMaintenanceExecution(context, level) && !assigned.ok) return assigned.response;

  const body = await request.json().catch(() => null);
  const operationId = typeof body?.operationId === 'string' ? body.operationId : '';
  const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
  const capturedAt = typeof body?.capturedAt === 'string' ? body.capturedAt : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId) || !notes || notes.length > 8000 || !Number.isFinite(Date.parse(capturedAt))) {
    return NextResponse.json({ error: 'Nota offline inválida.' }, { status: 400 });
  }
  const captureTime = Date.parse(capturedAt);
  if (captureTime > Date.now() + 300000 || captureTime < Date.now() - 30 * 86400000) {
    return NextResponse.json({ error: 'Fecha de captura fuera de rango; requiere revisión.' }, { status: 409 });
  }

  const capability=await context.supabase.rpc('motil_offline_note_preview_ready_v1');
  if(capability.error||capability.data!==true){const unavailable=atomicCloseUnavailable();return NextResponse.json(unavailable.body,{status:unavailable.status});}
  const {data,error}=await context.supabase.rpc('motil_append_offline_note_preview_v1',{p_org:context.organizationId,p_ot:id,p_operation_id:operationId,p_notes:notes,p_captured_at:capturedAt});
  if(error){
    const code=error.code;
    const message=error.message==='OFFLINE_NOTE_ORDER_CLOSED'?'La OT ya fue cerrada. Conserva la nota para revisión; no se añadió al cierre.':error.message==='OFFLINE_NOTE_CONFLICT'?'Operación offline en conflicto; requiere revisión.':'No se pudo sincronizar la nota offline.';
    return NextResponse.json({error:message},{status:code==='42501'?403:code==='55000'||code==='23505'?409:code==='22023'?400:code==='PGRST202'?503:500});
  }
  if(!data||data.ok!==true||!Number.isSafeInteger(Number(data.eventId)))return NextResponse.json({error:'No se recibió comprobante de sincronización. Conserva la nota para reintentar.'},{status:503});
  return NextResponse.json(data);
}
