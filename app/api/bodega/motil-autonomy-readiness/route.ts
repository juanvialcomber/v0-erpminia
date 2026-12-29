export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { buildMotilAutonomyReadiness, summarizeMotilAutonomyItems } from '@/lib/bodega/motil-autonomy-readiness.mjs';

const headers = { 'Cache-Control': 'private, no-store' };
const PAGE_SIZE = 1000;

async function readPaged(makeQuery: (from: number, to: number) => any) {
  const rows: any[] = [];
  let from = 0;
  let expected: number | null = null;
  while (true) {
    const res = await makeQuery(from, from + PAGE_SIZE - 1);
    if (res.error || !Array.isArray(res.data)) throw res.error || new Error('READ_FAILED');
    rows.push(...res.data);
    if (typeof res.count === 'number') expected = res.count;
    if (res.data.length < PAGE_SIZE || (expected !== null && rows.length >= expected)) break;
    from += PAGE_SIZE;
    if (from >= 50000) throw new Error('READ_TOO_LARGE');
  }
  if (expected !== null && rows.length !== expected) throw new Error('INCOMPLETE_READ');
  return rows;
}

function chunks(values: string[], size = 100) {
  const out: string[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const org = context.organizationId;
  if (access.organizationId !== org || access.user?.id !== context.userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403, headers });
  }
  const db = context.supabase as any;

  try {
    const warehouse = await db.from('warehouses').select('id,code')
      .eq('organization_id', org).eq('code', '002').maybeSingle();
    if (warehouse.error) throw warehouse.error;
    if (!warehouse.data?.id) throw new Error('WAREHOUSE_002_MISSING');
    const warehouseId = warehouse.data.id;

    const pilotRows = await readPaged((from, to) => db.from('bodega_motil_pilot_stock_v1')
      .select('canonical_product_id,stock_id,product_code,product_name,unit_of_measure,opened_at', { count: 'exact' })
      .eq('organization_id', org).eq('warehouse_id', warehouseId).order('product_code').range(from, to));

    const canonicalIds = [...new Set(pilotRows.map((r: any) => String(r.canonical_product_id || '')).filter(Boolean))] as string[];
    const stockRows: any[] = [];
    const mappingRows: any[] = [];
    for (const batch of chunks(canonicalIds)) {
      // Read warehouse_stock directly with exact ::text decimals: the pilot view alone is not proof of book consistency.
      stockRows.push(...await readPaged((from, to) => db.from('warehouse_stock')
        .select('id,canonical_product_id,quantity_on_hand:quantity_on_hand::text,quantity_reserved:quantity_reserved::text', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_id', warehouseId).in('canonical_product_id', batch).order('id').range(from, to)));
      mappingRows.push(...await readPaged((from, to) => db.schema('integration').from('laudus_products')
        .select('canonical_product_id,external_id,sku', { count: 'exact' })
        .eq('organization_id', org).in('canonical_product_id', batch).range(from, to)));
    }

    // Sum ALL posted book rows (opening, receipt, delivery, adjustment) for Central 002; helper filters by stock_id.
    const bookRows = await readPaged((from, to) => db.from('bodega_motil_movement_book_v1')
      .select('stock_id,movement_kind,quantity_delta:quantity_delta::text,posting_state', { count: 'exact' })
      .eq('organization_id', org).eq('warehouse_id', warehouseId).eq('posting_state', 'posted').order('id').range(from, to));

    const queueRows = await readPaged((from, to) => db.from('warehouse_voucher_stock_reconciliation_queue')
      .select('canonical_product_id,quantity:quantity::text', { count: 'exact' })
      .eq('organization_id', org).eq('warehouse_id', warehouseId).eq('status', 'pending').order('id').range(from, to));

    const externalIds = [...new Set(mappingRows.map((r: any) => String(r.external_id || '').trim()).filter(Boolean))] as string[];
    const laudusStocks: any[] = [];
    for (const batch of chunks(externalIds)) {
      laudusStocks.push(...await readPaged((from, to) => db.schema('integration').from('laudus_product_stock')
        .select('product_external_id,stock,source_date_to,synced_at', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_external_id', '002').in('product_external_id', batch).range(from, to)));
    }

    const cutoverRes = await db.from('bodega_stock_authority_cutovers')
      .select('authority_mode').eq('organization_id', org).limit(10);
    if (cutoverRes.error) throw cutoverRes.error;

    const settingsRes = await db.from('warehouse_voucher_settings')
      .select('enabled,deliveries_enabled,weekend_authorizations').eq('organization_id', org).maybeSingle();
    if (settingsRes.error) throw settingsRes.error;

    const initial = buildMotilAutonomyReadiness({ pilotRows, stockRows, bookRows, queueRows, mappingRows, laudusStocks });
    const itemsByPid = new Map(initial.items.map((i) => [i.canonicalProductId, i]));
    const pilotByPid = new Map(pilotRows.map((r: any) => [String(r.canonical_product_id), r]));
    const stockSelect = 'id,canonical_product_id,quantity_on_hand:quantity_on_hand::text,quantity_reserved:quantity_reserved::text';
    const bookSelect = 'stock_id,movement_kind,quantity_delta:quantity_delta::text,posting_state';
    const sameBalance = (a: any, b: any) => (!a && !b) || Boolean(a && b && a.quantity_on_hand === b.quantity_on_hand && a.quantity_reserved === b.quantity_reserved);

    // Bracketed verification: stock_before -> book -> stock_after. Only declare book_out_of_sync
    // when balance did not change across the book read (excludes races with concurrent vales).
    const pendingPids = new Set(initial.items.filter((i) => i.status === 'book_out_of_sync').map((i) => i.canonicalProductId));
    for (let attempt = 0; attempt < 3 && pendingPids.size > 0; attempt += 1) {
      const pids = [...pendingPids];
      const stockIds = pids.map((pid) => itemsByPid.get(pid)?.stockId).filter(Boolean) as string[];
      for (const stockBatch of chunks(stockIds)) {
        const beforeStocks = await readPaged((from, to) => db.from('warehouse_stock')
          .select(stockSelect, { count: 'exact' }).eq('organization_id', org).eq('warehouse_id', warehouseId).in('id', stockBatch).order('id').range(from, to));
        const midBook = await readPaged((from, to) => db.from('bodega_motil_movement_book_v1')
          .select(bookSelect, { count: 'exact' }).eq('organization_id', org).eq('warehouse_id', warehouseId).eq('posting_state', 'posted').in('stock_id', stockBatch).order('id').range(from, to));
        const afterStocks = await readPaged((from, to) => db.from('warehouse_stock')
          .select(stockSelect, { count: 'exact' }).eq('organization_id', org).eq('warehouse_id', warehouseId).in('id', stockBatch).order('id').range(from, to));

        const beforeById = new Map(beforeStocks.map((r: any) => [String(r.id), r]));
        const afterById = new Map(afterStocks.map((r: any) => [String(r.id), r]));
        for (const pid of pids) {
          const current = itemsByPid.get(pid);
          if (!current || !pendingPids.has(pid)) continue;
          const sid = current.stockId ? String(current.stockId) : '';
          const beforeRow = sid ? beforeById.get(sid) : null;
          const afterRow = sid ? afterById.get(sid) : null;
          if (!sameBalance(beforeRow, afterRow)) continue; // concurrent movement during read; retry
          const evaluated = buildMotilAutonomyReadiness({
            pilotRows: [pilotByPid.get(pid)].filter(Boolean),
            stockRows: afterStocks.filter((r: any) => String(r.canonical_product_id) === pid),
            bookRows: midBook,
            queueRows,
            mappingRows,
            laudusStocks,
          });
          if (evaluated.items[0]) itemsByPid.set(pid, evaluated.items[0]);
          pendingPids.delete(pid);
        }
      }
    }
    for (const pid of pendingPids) {
      const item = itemsByPid.get(pid);
      if (item) itemsByPid.set(pid, { ...item, status: 'verification_unstable', bookConsistent: false });
    }

    const finalView = summarizeMotilAutonomyItems([...itemsByPid.values()]);
    const result = { summary: finalView.summary, items: finalView.items, source: initial.source };
    return NextResponse.json({
      readOnly: true,
      warehouseCode: '002',
      authority: {
        laudusFormalAuthority: (cutoverRes.data || []).length === 0,
        cutoverRows: (cutoverRes.data || []).length,
      },
      pilotRules: settingsRes.data || null,
      source: result.source,
      summary: result.summary,
      items: result.items,
      generatedAt: new Date().toISOString(),
    }, { headers });
  } catch {
    return NextResponse.json({
      error: 'No fue posible verificar la autonomía completa del libro MOTIL en Central 002. No se muestra un estado parcial como válido.',
    }, { status: 503, headers });
  }
}
