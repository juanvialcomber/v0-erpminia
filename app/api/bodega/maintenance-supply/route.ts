export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { readReplenishmentEvidence } from '@/lib/bodega/replenishment-evidence';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';
import { isHistoricalLaudusConsumption } from '@/lib/maintenance/historical-laudus-consumption.mjs';
import { summarizeMotilOtDeliveries, motilOtDeliveryFor, motilDeliveryExceedsRequired, type MotilOtDeliverySummaryMap } from '@/lib/bodega/motil-ot-delivery-summary.mjs';

type RequirementRow = {
  id: string;
  work_order_id: string;
  canonical_product_id: string;
  quantity_required: number | string;
  quantity_available: number | string | null;
  quantity_shortage: number | string | null;
  status: string | null;
  required_date: string | null;
  notes: string | null;
};

type InstallationDeclaration = {
  requirement_id: string;
  work_order_id: string;
  canonical_product_id: string;
  installed_quantity: number | string;
  warehouse_reconciliation_status: string;
  confirmed_at: string | null;
};

type StockObservation = {
  canonical_product_id: string;
  laudus_stock: number | string | null;
  unit_of_measure: string | null;
  product_reconciliation_status: string | null;
  reconciliation_state: string | null;
  source_date_to: string | null;
  laudus_synced_at: string | null;
};

type WorkOrderRow = {
  id: string;
  work_order_number: string | null;
  title: string | null;
  status: string | null;
  priority: string | null;
  scheduled_date: string | null;
};

async function readMotilOtDeliveries(supabase: any, org: string, workOrderIds: string[]): Promise<MotilOtDeliverySummaryMap | null> {
  try {
    if (!workOrderIds.length) return summarizeMotilOtDeliveries([]);
    const warehouse = await supabase.from('warehouses').select('id')
      .eq('organization_id', org).eq('code', '002').maybeSingle();
    if (warehouse.error || !warehouse.data?.id) return null;
    const warehouseId = warehouse.data.id;
    const voucherIds: string[] = [];
    const workOrderByVoucher = new Map<string, string>();
    for (let offset = 0; offset < workOrderIds.length; offset += 100) {
      const res = await supabase.from('warehouse_consumption_vouchers')
        .select('id,work_order_id', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_id', warehouseId)
        .in('status', ['approved', 'delivered'])
        .in('work_order_id', workOrderIds.slice(offset, offset + 100)).limit(2000);
      if (res.error || !Array.isArray(res.data) || res.data.length >= 2000 || (res.count != null && res.count !== res.data.length)) return null;
      for (const row of res.data) {
        if (!row.id || !row.work_order_id) continue;
        voucherIds.push(String(row.id));
        workOrderByVoucher.set(String(row.id), String(row.work_order_id));
      }
    }
    const normalized: Array<{ work_order_id: string; canonical_product_id: string; delivered: string | null }> = [];
    // Up to 15 lines per voucher: 40 voucher IDs per batch plus exact-count pagination
    // prevents PostgREST's default max-rows cap from silently truncating totals.
    for (let offset = 0; offset < voucherIds.length; offset += 40) {
      const batchIds = voucherIds.slice(offset, offset + 40);
      const collected: any[] = [];
      let from = 0;
      let expectedCount: number | null = null;
      while (true) {
        const res = await supabase.from('warehouse_consumption_voucher_lines')
          .select('voucher_id,canonical_product_id,delivered:delivered::text', { count: 'exact' })
          .in('voucher_id', batchIds).range(from, from + 999);
        if (res.error || !Array.isArray(res.data)) return null;
        collected.push(...res.data);
        if (typeof res.count === 'number') expectedCount = res.count;
        if (res.data.length < 1000 || (expectedCount !== null && collected.length >= expectedCount)) break;
        from += 1000;
        if (from >= 20000) return null;
      }
      if (expectedCount !== null && collected.length !== expectedCount) return null;
      for (const line of collected) {
        const workOrderId = workOrderByVoucher.get(String(line.voucher_id));
        if (!workOrderId || !line.canonical_product_id) continue;
        normalized.push({ work_order_id: workOrderId, canonical_product_id: String(line.canonical_product_id), delivered: line.delivered == null ? null : String(line.delivered) });
      }
    }
    return summarizeMotilOtDeliveries(normalized);
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId || access.user?.id !== context.userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  }

  try {
    const [requirementsResult, authorityResult, organizationResult] = await Promise.all([
      context.supabase
        .from('work_order_material_requirements')
        .select('id,work_order_id,canonical_product_id,quantity_required,quantity_available,quantity_shortage,status,required_date,notes',{count:'exact'})
        .eq('organization_id', context.organizationId)
        .neq('status', 'cancelled')
        .order('required_date', { ascending: true, nullsFirst: false }).order('id')
        .limit(500),
      context.supabase
        .from('bodega_stock_source_authority_service_v1')
        .select('authority_state,authority_reason,latest_laudus_stock_sync,latest_laudus_stock_date')
        .eq('organization_id', context.organizationId)
        .maybeSingle(),
      context.supabase.from('organizations').select('slug').eq('id', context.organizationId).maybeSingle(),
    ]);

    if (requirementsResult.error) throw requirementsResult.error;
    if (authorityResult.error) throw authorityResult.error;
    if (organizationResult.error) throw organizationResult.error;

    const requirements = (requirementsResult.data || []) as RequirementRow[];
    const requirementIds = [...new Set(requirements.map((row) => row.id).filter(Boolean))];
    const workOrderIds = [...new Set(requirements.map((row) => row.work_order_id).filter(Boolean))];
    const productIds = [...new Set(requirements.map((row) => row.canonical_product_id).filter(Boolean))];

    const [workOrdersResult, productsResult, stockResult] = await Promise.all([
      workOrderIds.length
        ? context.supabase
            .from('maintenance_work_orders')
            .select('id,work_order_number,title,status,priority,scheduled_date')
            .eq('organization_id', context.organizationId)
            .in('id', workOrderIds)
        : Promise.resolve({ data: [], error: null }),
      productIds.length
        ? context.supabase
            .from('canonical_products_v1')
            .select('id,product_code,name,unit')
            .eq('organization_id', context.organizationId)
            .in('id', productIds)
        : Promise.resolve({ data: [], error: null }),
      productIds.length
        ? context.supabase
            .from('laudus_central_warehouse_stock_reconciliation_v1')
            .select('canonical_product_id,laudus_stock,unit_of_measure,product_reconciliation_status,reconciliation_state,source_date_to,laudus_synced_at')
            .eq('organization_id', context.organizationId)
            .in('canonical_product_id', productIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const secondaryError = workOrdersResult.error || productsResult.error || stockResult.error;
    if (secondaryError) throw secondaryError;

    // Declarations are evidence from supervisors, not warehouse issues.
    // Fetch only requirements visible in this tenant-scoped view, in bounded batches.
    const declarationChunks: InstallationDeclaration[] = [];
    for (let offset = 0; offset < requirementIds.length; offset += 50) {
      const { data: declarations, error: declarationsError } = await context.supabase
        .from('work_order_material_approval_installations')
        .select('requirement_id,work_order_id,canonical_product_id,installed_quantity,warehouse_reconciliation_status,confirmed_at')
        .eq('organization_id', context.organizationId)
        .in('requirement_id', requirementIds.slice(offset, offset + 50))
        .limit(50);
      if (declarationsError) throw declarationsError;
      declarationChunks.push(...((declarations || []) as InstallationDeclaration[]));
    }
    const declarationsByRequirement = new Map(
      declarationChunks.map((row) => [row.requirement_id, row]),
    );
    const motilDeliveries = await readMotilOtDeliveries(context.supabase, context.organizationId, workOrderIds);

    const workOrders = new Map((workOrdersResult.data || []).map((row: WorkOrderRow) => [row.id, row]));
    const products = new Map((productsResult.data || []).map((row: any) => [row.id, row]));
    // More than one Laudus source row may map to the same canonical product.
    // Never use last-row-wins for stock decisions: that silently picks an
    // arbitrary quantity when source identities have not been reconciled.
    const stockByProduct = new Map<string, StockObservation[]>();
    for (const observation of (stockResult.data || []) as StockObservation[]) {
      if (!observation.canonical_product_id) continue;
      const current = stockByProduct.get(observation.canonical_product_id) || [];
      current.push(observation);
      stockByProduct.set(observation.canonical_product_id, current);
    }

    const rows = requirements.flatMap((requirement) => {
      const workOrder = workOrders.get(requirement.work_order_id);
      const product = products.get(requirement.canonical_product_id);
      if (!workOrder || !product) return [];
      const candidate = declarationsByRequirement.get(requirement.id);
      const declaration = candidate?.work_order_id === requirement.work_order_id && candidate?.canonical_product_id === requirement.canonical_product_id ? candidate : null;
      const historicalLaudusConsumption = isHistoricalLaudusConsumption({
        organizationSlug: organizationResult.data?.slug,
        authorityState: authorityResult.data?.authority_state,
        stockDate: authorityResult.data?.latest_laudus_stock_date,
        orderStatus: workOrder.status, requirementStatus: requirement.status,
        reconciliationStatus: declaration?.warehouse_reconciliation_status,
        requiredQuantity: requirement.quantity_required,
        installedQuantity: declaration?.installed_quantity, confirmedAt: declaration?.confirmed_at,
      });
      const motilEntry = motilDeliveries ? motilOtDeliveryFor(motilDeliveries, workOrder.id, product.id) : null;
      const observations = stockByProduct.get(requirement.canonical_product_id) || [];
      const ambiguous = observations.length > 1 ||
        observations.some((row) => row.product_reconciliation_status === 'identity_conflict');
      const observation = ambiguous ? null : observations[0] || null;
      return [{
        requirementId: requirement.id,
        workOrderId: workOrder.id,
        workOrderNumber: workOrder.work_order_number,
        workOrderTitle: workOrder.title,
        workOrderStatus: workOrder.status,
        priority: workOrder.priority,
        scheduledDate: workOrder.scheduled_date,
        productId: product.id,
        productCode: product.product_code,
        productName: product.name,
        unit: product.unit || (observation?.product_reconciliation_status === 'identity_conflict' ? null : observation?.unit_of_measure) || null,
        quantityRequired: Number(requirement.quantity_required || 0),
        motilDeliveryState: motilDeliveries ? 'verified' as const : 'unavailable' as const,
        motilDeliveredQuantity: motilEntry ? motilEntry.quantity : null,
        motilDeliveredLineCount: motilEntry ? motilEntry.lineCount : 0,
        motilDeliveryExceedsRequired: motilEntry ? motilDeliveryExceedsRequired(motilEntry.quantity, requirement.quantity_required) : false,
        historicalQuantityAvailable: requirement.quantity_available === null ? null : Number(requirement.quantity_available),
        historicalShortage: requirement.quantity_shortage === null ? null : Number(requirement.quantity_shortage),
        requirementStatus: requirement.status,
        // Confirmed by supervisor; do NOT interpret as physical issue or reconciled stock.
        reportedInstalledQuantity: declaration ? Number(declaration.installed_quantity) : null,
        installationReconciliationStatus: declaration?.warehouse_reconciliation_status || null,
        installedReportDate: declaration?.confirmed_at || null,
        historicalLaudusConsumption,
        requiredDate: requirement.required_date,
        notes: requirement.notes,
        observedLaudusQuantity: observation?.laudus_stock == null ? null : Number(observation.laudus_stock),
        stockReconciliationState: ambiguous ? 'review_identity_conflict' : observation?.reconciliation_state || 'review',
        operationalResolution: null,
        stockSourceDate: observation?.source_date_to || null,
        stockSyncedAt: observation?.laudus_synced_at || null,
      }];
    });

    const replenishment = await readReplenishmentEvidence(context, rows.map(row => ({
      id: row.requirementId,
      workOrderId: row.workOrderId,
      productId: row.productId,
      orderStatus: row.workOrderStatus,
      status: row.requirementStatus,
      shortage: row.historicalShortage,
    })));

    return NextResponse.json({
      sourceAuthority: authorityResult.data || null,
      rows: rows.map(row => ({ ...row, replenishment: replenishment.get(row.requirementId) ?? null })),
      reportingDay: currentChileDate(),
      rowCount: rows.length,
      coverage: {
        total: requirementsResult.count ?? null, loaded: requirements.length,
        linked: rows.length, unlinked: requirements.length - rows.length,
        complete: requirementsResult.count === requirements.length && rows.length === requirements.length,
      },
      readOnly: true,
      installationQuantityMeaning: 'Cantidad declarada instalada por supervisión. No representa retiro, vale ni descuento de inventario. El consumo histórico considerado en Laudus no genera una nueva obligación ni acredita un movimiento individual.',
      stockQuantityMeaning: 'Saldo observado exclusivamente en Laudus Bodega Central (002); no representa una reserva ni disponibilidad para retirar.',
      motilDeliveryQuantityMeaning: 'Retiro fisico registrado como delivered en lineas de vales MOTIL de Bodega Central (002) en estados approved o delivered. Es retiro de bodega, no instalacion declarada ni reserva; la lectura no modifica stock.'
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    // Report the PostgREST error code in server logs, never in the user-facing
    // response. Keep canonical data and inventory untouched on read failure.
    const detail = error && typeof error === 'object'
      ? error as { code?: string; message?: string }
      : null;
    console.error('[bodega/maintenance-supply][GET]', {
      code: detail?.code || 'UNKNOWN',
      message: detail?.message || 'Unexpected query error',
    });
    return NextResponse.json(
      { error: 'No se pudo cargar la relación Bodega–Mantención' },
      { status: 500 },
    );
  }
}
