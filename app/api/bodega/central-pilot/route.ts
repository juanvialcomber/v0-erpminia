import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { stockSearchPattern } from '@/lib/bodega/stock-search-pattern.mjs';
import { uuid } from '@/lib/bodega/voucher-input.mjs';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };
function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers });
}
const productColumns = 'id:canonical_product_id,code:product_code,name:product_name,unit:unit_of_measure';

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const org = context.organizationId;
  if (access.user.id !== context.userId || access.organizationId !== org) return respond({ error: 'Organización no disponible.' }, 403);

  const params = request.nextUrl.searchParams;
  const id = params.get('productId');
  const code = params.get('q');
  if (params.getAll('productId').length > 1 || params.getAll('q').length > 1 ||
      (id !== null && (!uuid(id) || code !== null))) return respond({ error: 'Material inválido.' }, 400);

  const db = context.supabase;
  try {
    if (id === null) {
      const pattern = stockSearchPattern((code ?? '').slice(0, 80));
      if (!pattern || pattern.length < 2) return respond({ results: [], hasMore: false });
      const { data, error } = await db.from('bodega_motil_stock_count_catalog_v1').select(productColumns)
        .eq('organization_id', org).or(`product_code.ilike.%${pattern}%,product_name.ilike.%${pattern}%`)
        .order('product_code').order('canonical_product_id').limit(13);
      if (error) throw error;
      return respond({ results: (data ?? []).slice(0, 12), hasMore: (data?.length ?? 0) > 12 });
    }

    const [warehouse, product] = await Promise.all([
      db.from('warehouses').select('id').eq('organization_id', org).eq('code', '002').maybeSingle(),
      db.from('bodega_motil_stock_count_catalog_v1').select(productColumns).eq('organization_id', org)
        .eq('canonical_product_id', id).maybeSingle(),
    ]);
    if (warehouse.error || product.error) throw warehouse.error || product.error;
    if (!warehouse.data) return respond({ error: 'Bodega Central (002) no está configurada.' }, 503);
    if (!product.data) return respond({ error: 'El material no está disponible en el catálogo válido.' }, 404);
    const warehouseId = warehouse.data.id;
    const [laudus, physical, opening, motil, voucherSource, selection, permission] = await Promise.all([
      db.from('laudus_central_warehouse_stock_reconciliation_v1')
        .select('amount:laudus_stock::text,unit:unit_of_measure,cutoff:source_date_to,positions:stock_position_count,state:product_reconciliation_status')
        .eq('organization_id', org).eq('canonical_product_id', id).eq('inventory_eligibility', 'eligible').maybeSingle(),
      db.from('bodega_motil_stock_count_queue_v1')
        .select('id,amount:counted_quantity::text,unit:unit_of_measure,at:counted_at,decision')
        .eq('organization_id', org).eq('warehouse_id', warehouseId).eq('canonical_product_id', id)
        .order('counted_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle(),
      db.from('bodega_motil_movement_book_v1')
        .select('countId:count_id,amount:balance_after::text,unit:unit_of_measure,at:created_at')
        .eq('organization_id', org).eq('warehouse_id', warehouseId).eq('canonical_product_id', id)
        .eq('movement_kind', 'opening').eq('posting_state', 'posted').maybeSingle(),
      db.from('bodega_motil_pilot_stock_v1')
        .select('countId:count_id,amount:quantity_on_hand::text,unit:unit_of_measure')
        .eq('organization_id', org).eq('warehouse_id', warehouseId).eq('canonical_product_id', id).maybeSingle(),
      db.from('bodega_inventory_operational_service_v1').select('reconciliation_state')
        .eq('organization_id', org).eq('canonical_product_id', id).maybeSingle(),
      db.from('motil_central_voucher_pilot_status_v1').select('canonical_product_id,verified')
        .eq('organization_id', org).eq('warehouse_id', warehouseId).maybeSingle(),
      db.rpc('motil_bodega_can_confirm_own_opening_v1', {
        p_organization_id: org, p_warehouse_id: warehouseId, p_actor_profile_id: context.userId,
      }),
    ]);
    return respond({
      product: product.data,
      laudus: laudus.error ? null : laudus.data,
      physical: physical.error ? null : physical.data,
      opening: opening.error ? null : opening.data,
      motil: motil.error ? null : motil.data,
      voucherSourceState: voucherSource.data?.reconciliation_state ?? null,
      unavailable: [laudus, physical, opening, motil, voucherSource].flatMap((result, index) =>
        result.error ? [['laudus', 'physical', 'opening', 'motil', 'voucherSource'][index]] : []),
      nativeVoucher: {
        state: selection.error ? 'unavailable' : selection.data == null ? 'not_selected' :
          selection.data.canonical_product_id !== id ? 'another_selected' : selection.data.verified === true ? 'active' : 'blocked',
        canSelect: !selection.error && !selection.data && !permission.error && permission.data === true,
      },
      readOnly: true,
    });
  } catch {
    return respond({ error: 'No pudimos consultar Bodega Central. Intenta de nuevo.' }, 503);
  }
}
