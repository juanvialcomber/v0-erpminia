export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { buildAssetInventoryQuality, readInventoryPages } from '@/lib/finance/asset-inventory-quality.mjs';
import type { InventoryAsset, InventoryFinancialRow } from '@/lib/finance/asset-inventory-quality.mjs';

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.FIN_FINANZAS);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  try {
    const { data: source, error } = await context.supabase
      .from('motil_finance_workbook_imports')
      .select('id,source_cutoff_date,review_status')
      .eq('organization_id', context.organizationId)
      .eq('source_kind', 'fixed_asset_depreciation_model')
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .limit(1).maybeSingle();
    if (error) throw error;
    const [assets, financialRows] = await Promise.all([
      readInventoryPages<InventoryAsset>((start, end) => context.supabase
        .from('canonical_assets_current')
        .select('id,is_active,asset_code,name,location,cost_center_code,acquisition_date,acquisition_cost', { count: 'exact' })
        .eq('organization_id', context.organizationId).order('id', { ascending: true }).range(start, end)),
      source ? readInventoryPages<InventoryFinancialRow>((start, end) => context.supabase
        .from('motil_finance_asset_stage')
        .select('id,canonical_asset_id,net_book_value,source_sheet,source_row,source_sha256,economic_identity_conflict:source_payload->economic_identity_conflict', { count: 'exact' })
        .eq('organization_id', context.organizationId).eq('import_id', source.id)
        .order('id', { ascending: true }).range(start, end)) : Promise.resolve([]),
    ]);
    const quality = buildAssetInventoryQuality(assets, financialRows, Boolean(source));
    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      source: source ? { cutoffDate: source.source_cutoff_date, reviewStatus: source.review_status } : null,
      ...quality,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'No fue posible verificar el inventario completo. Reintenta la consulta.' }, { status: 503 });
  }
}
