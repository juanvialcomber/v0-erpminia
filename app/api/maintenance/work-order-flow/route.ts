export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getModuleAccessLevel, MODULE_KEYS } from '@/lib/api/module-access';

type Overview = {
  total: number;
  planned: number;
  in_progress: number;
  waiting_procurement: number;
  waiting_parts: number;
  missing_asset: number;
  missing_person: number;
  completed: number;
  totalCost: number | null;
  unresolvedWorkOrderCount: number;
  purchaseCommitment: number;
};

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    const accessLevel = await getModuleAccessLevel(
      context.userId,
      context.role,
      MODULE_KEYS.MANT_OPERACIONES,
    );

    if (accessLevel !== 'LEC' && accessLevel !== 'ED') {
      return NextResponse.json(
        { error: 'Acceso a Mantención no autorizado para este usuario' },
        { status: 403 },
      );
    }

    const status = request.nextUrl.searchParams.get('status')?.trim();
    const includeLegacy = request.nextUrl.searchParams.get('includeLegacy') === 'true';
    const limit = Math.min(Math.max(Number(request.nextUrl.searchParams.get('limit') || 100), 1), 500);
    const sourceView = includeLegacy ? 'maintenance_work_order_flow_v1' : 'maintenance_operational_work_order_flow_v1';

    let query = context.supabase
      .from(sourceView)
      .select('*')
      .eq('organization_id', context.organizationId)
      .order('scheduled_date', { ascending: false, nullsFirst: false })
      .limit(limit);

    if (status) query = query.eq('flow_status', status);

    const { data, error } = await query;
    if (error) throw error;

    const observedAmount = (value: unknown): number | null => value == null || value === '' || typeof value === 'boolean' || !Number.isFinite(Number(value)) ? null : Number(value);
    const sourceRows = data || [];
    // The legacy flow view still exposes the raw external field; overlay the canonical read projection on the exact rows being returned.
    const ids = Array.from(new Set(sourceRows.map(row=>row.work_order_id).filter(Boolean)));
    const byOrder = new Map<string,{parts_cost:unknown;labor_cost:unknown;external_cost:unknown;total_cost:unknown}>();
    for (let offset=0;offset<ids.length;offset+=100) {
      const chunk=ids.slice(offset,offset+100);
      const {data:costRows,error:costError}=await context.supabase.from('work_order_cost_summary').select('work_order_id,parts_cost,labor_cost,external_cost,total_cost').eq('organization_id',context.organizationId).in('work_order_id',chunk);
      if (costError) throw costError;
      for(const row of costRows || []) {
        if(!chunk.includes(row.work_order_id) || byOrder.has(row.work_order_id)) throw Error('WORK_ORDER_COST_SCOPE_CONFLICT');
        byOrder.set(row.work_order_id,row);
      }
    }
    const rows = sourceRows.map(row=>{const c=byOrder.get(row.work_order_id);return {...row,parts_cost:observedAmount(c?.parts_cost),labor_cost:observedAmount(c?.labor_cost),external_cost:observedAmount(c?.external_cost),total_cost:observedAmount(c?.total_cost)};});
    const overview = rows.reduce<Overview>((acc, row) => {
      acc.total += 1;
      switch (row.flow_status) {
        case 'planned': acc.planned += 1; break;
        case 'in_progress': acc.in_progress += 1; break;
        case 'waiting_procurement': acc.waiting_procurement += 1; break;
        case 'waiting_parts': acc.waiting_parts += 1; break;
        case 'missing_asset': acc.missing_asset += 1; break;
        case 'missing_person': acc.missing_person += 1; break;
        case 'completed': acc.completed += 1; break;
      }
      if (row.total_cost === null) { acc.unresolvedWorkOrderCount += 1; acc.totalCost = null; }
      else if (acc.totalCost !== null) acc.totalCost += row.total_cost;
      acc.purchaseCommitment += Number(row.purchase_commitment || 0);
      return acc;
    }, {
      total: 0,
      planned: 0,
      in_progress: 0,
      waiting_procurement: 0,
      waiting_parts: 0,
      missing_asset: 0,
      missing_person: 0,
      completed: 0,
      totalCost: 0,
      unresolvedWorkOrderCount: 0,
      purchaseCommitment: 0,
    });

    return NextResponse.json({ rows, overview, legacyExcluded: !includeLegacy, source: `public.${sourceView}` });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo cargar el flujo de órdenes de trabajo';
    console.error('[maintenance/work-order-flow]', error);
    return NextResponse.json({ rows: [], error: message }, { status: 500 });
  }
}

