export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { buildProcurementReceiptMotilTrace } from '@/lib/bodega/procurement-receipt-motil-trace.mjs';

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

    const receiptLines = await readPaged((from, to) => db.from('procurement_operational_receipt_lines')
      .select('id,receipt_id,canonical_product_id,accepted:quantity_accepted::text,receipt:procurement_operational_receipts!inner(id,receipt_number,received_at,organization_id)', { count: 'exact' })
      .eq('organization_id', org).eq('receipt.organization_id', org).gt('quantity_accepted', 0)
      .order('id').range(from, to));

    const productIds = [...new Set(receiptLines.map((r: any) => String(r.canonical_product_id || '')).filter(Boolean))] as string[];
    const productRows: any[] = [];
    const pilotIds = new Set<string>();
    const bookRows: any[] = [];

    for (const batch of chunks(productIds)) {
      productRows.push(...await readPaged((from, to) => db.from('canonical_products_v1')
        .select('id,product_code,name,unit,is_active,validation_status,source_file')
        .eq('organization_id', org).in('id', batch).range(from, to)));
      // Fail closed: never label a material as unopened just because pilot stock failed to read.
      const pilot = await readPaged((from, to) => db.from('bodega_motil_pilot_stock_v1')
        .select('canonical_product_id', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_id', warehouseId).in('canonical_product_id', batch).range(from, to));
      for (const p of pilot) pilotIds.add(String(p.canonical_product_id));
    }

    const receiptNumbers = [...new Set(receiptLines.map((r: any) => String(r.receipt?.receipt_number || '').trim()).filter(Boolean))] as string[];
    for (const batch of chunks(receiptNumbers)) {
      bookRows.push(...await readPaged((from, to) => db.from('bodega_motil_movement_book_v1')
        .select('canonical_product_id,quantity_delta:quantity_delta::text,reference_doc', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_id', warehouseId)
        .eq('movement_kind', 'receipt').eq('posting_state', 'posted')
        .in('reference_doc', batch).range(from, to)));
    }

    const byProduct = new Map(productRows.map((p: any) => [String(p.id), p]));
    const normalized = receiptLines.map((r: any) => {
      const pid = String(r.canonical_product_id);
      const p: any = byProduct.get(pid) || {};
      return {
        lineId: r.id,
        receiptId: String(r.receipt_id),
        receiptNumber: r.receipt?.receipt_number || '',
        receivedAt: r.receipt?.received_at || null,
        productId: pid,
        sku: p.product_code || null,
        productName: p.name || null,
        unit: p.unit || null,
        accepted: r.accepted == null ? null : String(r.accepted),
        inPilotStock: pilotIds.has(pid),
        isActive: p.is_active === true,
        validationStatus: p.validation_status || null,
        sourceFile: p.source_file || null,
      };
    }).filter((r: any) => r.receiptNumber);

    const trace = buildProcurementReceiptMotilTrace(normalized, bookRows);
    return NextResponse.json({
      readOnly: true,
      warehouseCode: '002',
      summary: trace.summary,
      items: trace.items,
      matchingMeaning: 'Cruce informativo por referencia exacta: la recepción manual del libro MOTIL guarda reference_doc de texto libre (sin FK al comprobante de Compras). Este informe no publica movimientos, no cierra recepciones de Compras y no modifica stock.',
      generatedAt: new Date().toISOString(),
    }, { headers });
  } catch {
    return NextResponse.json({
      error: 'No fue posible verificar la trazabilidad completa recepciones–libro MOTIL. No se muestra un cruce parcial como válido.',
    }, { status: 503, headers });
  }
}
