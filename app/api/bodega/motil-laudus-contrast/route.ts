export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import {
  CONTRAST_STATES,
  buildMotilLaudusContrast,
  filterContrastItems,
} from '@/lib/bodega/motil-laudus-central-contrast.mjs';

const headers = { 'Cache-Control': 'private, no-store' };
const PAGE_SIZE = 1000;
const CHUNK_SIZE = 100;

async function readPaged(makeQuery: (from: number, to: number) => any) {
  const rows: any[] = [];
  let start = 0;
  while (true) {
    const res = await makeQuery(start, start + PAGE_SIZE - 1);
    if (res.error) throw res.error;
    const batch = Array.isArray(res.data) ? res.data : [];
    rows.push(...batch);
    const total = typeof res.count === 'number' ? res.count : null;
    if (batch.length < PAGE_SIZE || (total !== null && rows.length >= total)) {
      if (total !== null && rows.length !== total) throw new Error('INCOMPLETE_READ');
      return rows;
    }
    start += PAGE_SIZE;
  }
}

function chunks(values: string[], size = CHUNK_SIZE) {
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
  if (access.organizationId !== org || access.user.id !== context.userId) {
    return NextResponse.json({ error: 'Organización no verificada.' }, { status: 403, headers });
  }

  const stateParam = request.nextUrl.searchParams.get('state') || 'all';
  const state = (CONTRAST_STATES as readonly string[]).includes(stateParam) ? stateParam : 'all';
  const q = (request.nextUrl.searchParams.get('q') || '').trim().slice(0, 80);
  const db = context.supabase as any;

  try {
    const warehouseRes = await db.from('warehouses').select('id,code').eq('organization_id', org).eq('code', '002').maybeSingle();
    if (warehouseRes.error) throw warehouseRes.error;
    if (!warehouseRes.data) throw new Error('WAREHOUSE_002_NOT_FOUND');
    const warehouseId = warehouseRes.data.id;

    const openedRows = await readPaged((from, to) => db.from('bodega_motil_pilot_stock_v1')
      .select('canonical_product_id,product_code,product_name,unit_of_measure,quantity_on_hand,quantity_reserved,quantity_available,opened_at', { count: 'exact' })
      .eq('organization_id', org).order('product_code').range(from, to));
    const canonicalIds = [...new Set(openedRows.map((r: any) => String(r.canonical_product_id)).filter(Boolean))] as string[];

    const mappingRows: any[] = [];
    for (const batch of chunks(canonicalIds)) {
      mappingRows.push(...await readPaged((from, to) => db.schema('integration').from('laudus_products')
        .select('canonical_product_id,external_id,sku', { count: 'exact' })
        .eq('organization_id', org).in('canonical_product_id', batch).range(from, to)));
    }

    const externalIds = [...new Set(mappingRows.map((r: any) => String(r.external_id || '').trim()).filter(Boolean))] as string[];
    const stockRows: any[] = [];
    for (const batch of chunks(externalIds)) {
      stockRows.push(...await readPaged((from, to) => db.schema('integration').from('laudus_product_stock')
        .select('product_external_id,stock,source_date_to,synced_at', { count: 'exact' })
        .eq('organization_id', org).eq('warehouse_external_id', '002').in('product_external_id', batch).range(from, to)));
    }

    const bookRows = await readPaged((from, to) => db.from('bodega_motil_movement_book_v1')
      .select('canonical_product_id,movement_kind,quantity_delta', { count: 'exact' })
      .eq('organization_id', org).eq('warehouse_id', warehouseId).eq('posting_state', 'posted').range(from, to));

    const cutoverRes = await db.from('bodega_stock_authority_cutovers')
      .select('authority_mode,effective_from').eq('organization_id', org).limit(10);
    if (cutoverRes.error) throw cutoverRes.error;

    const contrast = buildMotilLaudusContrast({ openedRows, mappingRows, stockRows, bookRows, bookComplete: true });
    const items = filterContrastItems(contrast.items, { state, q });

    return NextResponse.json({
      readOnly: true,
      warehouseCode: '002',
      laudusWarehouseExternalId: '002',
      authority: {
        laudusPrimary: (cutoverRes.data || []).length === 0,
        cutoverRows: (cutoverRes.data || []).length,
        cutoverModes: (cutoverRes.data || []).map((r: any) => r.authority_mode),
      },
      source: {
        laudusSourceDateTo: contrast.laudusSourceDateTo,
        laudusSyncedAt: contrast.laudusSyncedAt,
      },
      summary: contrast.summary,
      filters: { state, q, totalFiltered: items.length },
      items,
      generatedAt: new Date().toISOString(),
    }, { headers });
  } catch {
    return NextResponse.json({
      error: 'No fue posible leer el contraste completo MOTIL–Laudus. No se muestra un contraste parcial como válido.',
    }, { status: 503, headers });
  }
}
