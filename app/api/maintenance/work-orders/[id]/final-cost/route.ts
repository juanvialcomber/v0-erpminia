import { currentClosureSnapshot } from '@/lib/maintenance/closure-cost-cycle.mjs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const { id } = await params;

  try {
    const [{ data: cost, error: costError }, { data: snapshots, error: snapshotError }, {data: closeEvents, error: closeEventError} ] = await Promise.all([
      context.supabase
        .from('work_order_final_cost_v1')
        .select('*')
        .eq('organization_id', context.organizationId)
        .eq('work_order_id', id)
        .maybeSingle(),
      context.supabase
        .from('work_order_closure_cost_snapshots')
        .select('id,closure_sequence,canonical_asset_id,cost_center_id,parts_cost,labor_cost,external_services_cost,legacy_external_cost,effective_external_cost,procurement_received_cost,procurement_currency,procurement_currency_count,total_cost,external_cost_basis,closed_at')
        .eq('organization_id', context.organizationId)
        .eq('work_order_id', id)
        .order('closure_sequence', { ascending: false })
        .limit(1),
      context.supabase.from('work_order_events').select('id,payload').eq('organization_id',context.organizationId).eq('work_order_id',id).eq('event_type','work_order_closed').order('id',{ascending:false}).limit(1),
    ]);
    if (costError) throw costError;
    if (snapshotError) throw snapshotError;
    if (closeEventError) throw closeEventError;
    if (!cost) return NextResponse.json({ error: 'No se encontró la orden de trabajo' }, { status: 404 });
    const reconciliation=closeEvents?.[0]?.payload?.technical_close===true&&snapshots?.[0]
      ? await context.supabase.from('work_order_events').select('payload').eq('organization_id',context.organizationId).eq('work_order_id',id).eq('event_type','technical_close_cost_finalized').order('id',{ascending:false}).limit(1)
      : {data:null,error:null};
    if(reconciliation.error)throw reconciliation.error;
    const snapshot=currentClosureSnapshot(snapshots?.[0],closeEvents?.[0],reconciliation.data?.[0]);
    const closed=cost.status==='completed';
    const source=closed?snapshot:cost;
    const conflict=closed?snapshot?.external_cost_basis==='conflict':cost.external_cost_conflict===true;
    const projection={...cost,parts_cost:source?.parts_cost??null,labor_cost:source?.labor_cost??null,effective_external_cost:conflict?null:source?.effective_external_cost??null,external_services_cost:source?.external_services_cost??null,legacy_external_cost:source?.legacy_external_cost??null,total_cost:conflict?null:source?.total_cost??null,external_cost_basis:source?.external_cost_basis??null,external_cost_conflict:conflict,procurement_received_cost:source?.procurement_received_cost??null,procurement_currency:source?.procurement_currency??null,procurement_currency_count:source?.procurement_currency_count??null,cost_source:source?(closed?'closure_snapshot':'live'):'unavailable'};
    return NextResponse.json({ data: projection, latestSnapshot: snapshot });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo cargar el costo final de la orden';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

