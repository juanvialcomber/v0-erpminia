export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getContext(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  if (!access.authorized) return { ok: false as const, response: access.response };
  const context = await getOrganizationContext(request);
  if (!context.ok) return { ok: false as const, response: context.response };
  if (access.user.id !== context.userId || access.organizationId !== context.organizationId) {
    return { ok: false as const, response: NextResponse.json({ error: 'No se pudo verificar tu organización.' }, { status: 403 }) };
  }
  return { ok: true as const, context };
}

function cleanProductIds(raw: unknown): string[] | null | 'invalid' {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length > 500) return 'invalid';
  const ids = raw.map((v) => String(v));
  if (ids.some((id) => !UUID.test(id))) return 'invalid';
  return Array.from(new Set(ids));
}

function mapSeedError(message: string) {
  if (message.includes('seed_requires_warehouse_head_confirmation') || message.includes('not_authorized')) {
    return NextResponse.json({ error: 'La siembra inicial la confirma Jefatura de Bodega Central (Esteban) con su usuario.' }, { status: 403 });
  }
  if (message.includes('seed_batch_idempotency_conflict') || message.includes('request_id_required') || message.includes('invalid_seed_mode')) {
    return NextResponse.json({ error: message }, { status: 400 });
  }
  return NextResponse.json({ error: 'No se pudo completar la operación de siembra en Central 002.' }, { status: 500 });
}

export async function GET(request: NextRequest) {
  const gate = await getContext(request);
  if (!gate.ok) return gate.response;
  const { context } = gate;
  try {
    const maxRaw = Number(request.nextUrl.searchParams.get('maxItems') || 200);
    const maxItems = Number.isFinite(maxRaw) ? Math.min(500, Math.max(1, Math.trunc(maxRaw))) : 200;
    const idsParam = request.nextUrl.searchParams.get('productIds');
    const productIds = cleanProductIds(idsParam ? idsParam.split(',') : null);
    if (productIds === 'invalid') return NextResponse.json({ error: 'productIds inválidos.' }, { status: 400 });
    const { data, error } = await context.supabase.rpc('motil_seed_central_opening_from_laudus_v1', {
      p_org: context.organizationId,
      p_actor: context.userId,
      p_mode: 'preview',
      p_request_id: null,
      p_max_items: maxItems,
      p_product_ids: productIds,
    });
    if (error) return mapSeedError(error.message || '');
    return NextResponse.json({ preview: data });
  } catch {
    return NextResponse.json({ error: 'No se pudo calcular la vista previa de siembra.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const gate = await getContext(request);
  if (!gate.ok) return gate.response;
  const { context } = gate;
  try {
    const body = await request.json().catch(() => ({}));
    const requestId = String(body?.requestId || '');
    if (!UUID.test(requestId)) return NextResponse.json({ error: 'requestId UUID es obligatorio.' }, { status: 400 });
    const maxRaw = Number(body?.maxItems ?? 200);
    if (!Number.isInteger(maxRaw) || maxRaw < 1 || maxRaw > 500) {
      return NextResponse.json({ error: 'maxItems debe ser un entero entre 1 y 500.' }, { status: 400 });
    }
    const productIds = cleanProductIds(body?.productIds);
    if (productIds === 'invalid') return NextResponse.json({ error: 'productIds inválidos.' }, { status: 400 });
    const { data, error } = await context.supabase.rpc('motil_seed_central_opening_from_laudus_v1', {
      p_org: context.organizationId,
      p_actor: context.userId,
      p_mode: 'execute',
      p_request_id: requestId,
      p_max_items: maxRaw,
      p_product_ids: productIds,
    });
    if (error) return mapSeedError(error.message || '');
    return NextResponse.json({ result: data });
  } catch {
    return NextResponse.json({ error: 'No se pudo ejecutar la siembra inicial de Central 002.' }, { status: 500 });
  }
}
