export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from '@/lib/maintenance/atomic-close-api.mjs';
import { requireOperationalMaintenanceWorkOrder } from '@/lib/maintenance/work-order-scope';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';
import { canBypassAssignedMaintenanceExecution, requireAssignedMaintenanceExecution } from '@/lib/maintenance/work-order-execution-access';
import { resolveWorkshopHeadScope, workshopHeadCanAccessOrder } from '@/lib/maintenance/workshop-site-scope';

export async function POST(request: NextRequest) {
  if(process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)){const result=atomicCloseUnavailable();return NextResponse.json(result.body,{status:result.status});}
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    const body = await request.json();
    const workOrderId = String(body?.workOrderId || '').trim();
    const workshopScope = await resolveWorkshopHeadScope(context);
    if (workshopScope.isWorkshopHead) {
      const { data: scopedOrder, error: scopeError } = await context.supabase
        .from('maintenance_work_orders').select('workshop_site,assigned_person_id')
        .eq('organization_id', context.organizationId)
        .eq('id', workOrderId).maybeSingle();
      if (scopeError) throw scopeError;
      if (!scopedOrder || !workshopHeadCanAccessOrder(workshopScope, scopedOrder)) {
        return NextResponse.json({ error: 'OT fuera de tu faena' }, { status: 403 });
      }
    }
    const accessLevel = await getModuleAccessLevel(context.userId, context.role, MODULE_KEYS.MANT_OPERACIONES);
    if (!canBypassAssignedMaintenanceExecution(context, accessLevel)) {
      const executionAccess = await requireAssignedMaintenanceExecution(context, workOrderId);
      if (!executionAccess.ok) return executionAccess.response;
    }
    const mode = String(body?.mode || '').trim();
    const notes = String(body?.notes || '').trim() || null;

    if (!workOrderId || !['meter_reading', 'not_available'].includes(mode)) {
      return NextResponse.json({ error: 'Evidencia de horómetro inválida' }, { status: 400 });
    }

    let meterHours: number | null = null;
    let recordedAt: string | null = null;
    let unavailableReason: string | null = null;

    if (mode === 'meter_reading') {
      meterHours = Number(body?.meterHours);
      recordedAt = String(body?.recordedAt || '').trim();
      if (!Number.isFinite(meterHours) || meterHours < 0 || !recordedAt || Number.isNaN(new Date(recordedAt).getTime())) {
        return NextResponse.json({ error: 'Ingresa una lectura y fecha válidas' }, { status: 400 });
      }
    } else {
      unavailableReason = String(body?.unavailableReason || '').trim();
      if (!unavailableReason) return NextResponse.json({ error: 'Indica por qué el horómetro no está disponible' }, { status: 400 });
    }

    const gate=await requireOperationalMaintenanceWorkOrder(context.supabase,context.organizationId,workOrderId);
    if(!gate.ok)return NextResponse.json({error:gate.error,record_scope:gate.scope},{status:gate.status});
    const { data: workOrder, error: workOrderError } = await context.supabase
      .from('maintenance_work_orders')
      .select('id,organization_id,canonical_asset_id,status')
      .eq('organization_id', context.organizationId)
      .eq('id', workOrderId)
      .maybeSingle();
    if (workOrderError) throw workOrderError;
    if (!workOrder) return NextResponse.json({ error: 'OT no pertenece a la organización' }, { status: 404 });

    const recordedAtIso = recordedAt ? new Date(recordedAt).toISOString() : new Date().toISOString();
    const {data,error}=await context.supabase.rpc('motil_record_runtime_evidence_preview_v2',{
      p_org:context.organizationId,p_work_order_id:workOrderId,p_meter_hours:meterHours,p_recorded_at:recordedAtIso,p_unavailable_reason:unavailableReason,p_notes:notes,
    });
    if(error){const result=atomicWriterError(error);return NextResponse.json(result.body,{status:result.status});}
    return NextResponse.json({evidenceId:data,mode});
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'No se pudo registrar la evidencia de horómetro' }, { status: 500 });
  }
}
