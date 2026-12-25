export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { OPENING_CANDIDATE_STATES,centralOpeningPlan } from '@/lib/bodega/central-opening-plan.mjs';
import { stockSearchPattern } from '@/lib/bodega/stock-search-pattern.mjs';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

const allowedStates = new Set([
  'opening_positive',
  'opening_zero',
  'review_all',
  'review_identity_conflict',
  'review_missing_motil_product',
  'review_negative_source',
  'review_stale_source',
  'review_source_authority',
  'review_fractional_precision',
  'review_existing_central_balance',
  'review_duplicate_unassigned_rows',
  'review_unassigned_balance_or_history',
  'candidate_assign_zero_row',
  'candidate_create_opening_row',
  'already_canonical',
  'zero_no_opening_balance',
]);

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if(access.organizationId!==context.organizationId||access.user.id!==context.userId)
    return NextResponse.json({error:'Organización no verificada.'},{status:403});

  const requestedState = request.nextUrl.searchParams.get('state') || 'all';
  const searchRaw=(request.nextUrl.searchParams.get('q')||'').trim().slice(0,80);
  const search=searchRaw?stockSearchPattern(searchRaw):null;
  if(searchRaw&&!search)return NextResponse.json({error:'Busca por código o descripción.'},{status:400});
  if (requestedState !== 'all' && !allowedStates.has(requestedState)) {
    return NextResponse.json({ error: 'Estado de vista previa inválido.' }, { status: 400 });
  }

  const requestedLimit = Number(request.nextUrl.searchParams.get('limit') || 25);
  const requestedOffset = Number(request.nextUrl.searchParams.get('offset') || 0);
  const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, Math.trunc(requestedLimit))) : 25;
  const offset = Number.isFinite(requestedOffset) ? Math.max(0, Math.trunc(requestedOffset)) : 0;

  try {
    let rowsQuery = (context.supabase as any)
      .from('bodega_central_stock_canonicalization_preview_v1')
      .select('canonical_product_id,sku,description,unit_of_measure,source_quantity,source_position_count,source_identity_count,has_negative_position,has_fractional_position,source_cutoff,source_synced_at,canonicalization_state', { count: 'exact' })
      .eq('organization_id', context.organizationId)
      .order('sku', { ascending: true }).order('canonical_product_id',{ascending:true});
    if(requestedState==='opening_positive')rowsQuery=rowsQuery.in('canonicalization_state',[...OPENING_CANDIDATE_STATES]).gt('source_quantity',0);
    else if(requestedState==='opening_zero')rowsQuery=rowsQuery.in('canonicalization_state',[...OPENING_CANDIDATE_STATES]).eq('source_quantity',0);
    else if(requestedState==='review_all')rowsQuery=rowsQuery.like('canonicalization_state','review_%');
    else if(requestedState!=='all')rowsQuery=rowsQuery.eq('canonicalization_state',requestedState);
    if(search)rowsQuery=rowsQuery.or('sku.ilike.%'+search+'%,description.ilike.%'+search+'%');
    const candidates=()=>context.supabase.from('bodega_central_stock_canonicalization_preview_v1')
      .select('canonical_product_id',{head:true,count:'exact'}).eq('organization_id',context.organizationId)
      .in('canonicalization_state',[...OPENING_CANDIDATE_STATES]);

    const [summaryResult, rowsResult,positive,zero] = await Promise.all([
      (context.supabase as any)
        .from('bodega_central_stock_canonicalization_summary_v1')
        .select('warehouse_id,source_cutoff,source_synced_at,authority_state,products_reviewed,existing_zero_rows_to_assign,opening_rows_to_create,already_canonical,requires_review,identity_conflicts,missing_motil_products,negative_source_products,fractional_products,stale_source_products,zero_without_opening_balance')
        .eq('organization_id', context.organizationId)
        .maybeSingle(),
      rowsQuery.range(offset, offset + limit - 1),
      candidates().gt('source_quantity',0),candidates().eq('source_quantity',0),
    ]);

    if (summaryResult.error) throw summaryResult.error;
    if (rowsResult.error) throw rowsResult.error;
    if(positive.error||zero.error||positive.count===null||zero.count===null||
       rowsResult.count===null||!Array.isArray(rowsResult.data)||
       rowsResult.data.length!==Math.max(0,Math.min(limit,rowsResult.count-offset)))
      throw new Error('Incomplete central opening evidence');
    if(!summaryResult.data&&(positive.count>0||zero.count>0||rowsResult.count>0))throw new Error('Unverified central summary');
    const plan=summaryResult.data?centralOpeningPlan(summaryResult.data,positive.count,zero.count):null;

    return NextResponse.json({
      summary: summaryResult.data || null,
      rows: rowsResult.data,
      count: rowsResult.count,
      plan,
      limit,
      offset,
      readOnly: true,
      applied: false,
    });
  } catch (error) {
    console.error('[bodega/central-canonicalization][GET]', error);
    return NextResponse.json({ error: 'No fue posible preparar la vista previa de canonización.' }, { status: 500 });
  }
}
