export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const headers = { 'Cache-Control': 'private, no-store' };

async function getContext(request: NextRequest, write: boolean) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO, write);
  if (!access.authorized) return { ok: false as const, response: access.response };
  const context = await getOrganizationContext(request);
  if (!context.ok) return { ok: false as const, response: context.response };
  if (access.user.id !== context.userId || access.organizationId !== context.organizationId) {
    return { ok: false as const, response: NextResponse.json({ error: 'Organización no disponible.' }, { status: 403, headers }) };
  }
  return { ok: true as const, context };
}

export async function GET(request: NextRequest) {
  const gate = await getContext(request, false);
  if (!gate.ok) return gate.response;
  const { context } = gate;
  const { data, error } = await context.supabase.rpc('motil_seed_central_opening_from_laudus_v1', {
    p_org: context.organizationId, p_actor: context.userId, p_payload: { mode: 'preview' },
  });
  if (error) {
    return NextResponse.json({ error: 'No se pudo leer la vista previa de saldos Laudus bodega 002.' }, { status: 503, headers });
  }
  return NextResponse.json({ preview: data }, { headers });
}

export async function POST(request: NextRequest) {
  const gate = await getContext(request, true);
  if (!gate.ok) return gate.response;
  const { context } = gate;
  const body = await request.json().catch(() => null);
  if (!body || body.confirmed !== true || !UUID.test(String(body.requestId || ''))) {
    return NextResponse.json({ error: 'Confirma la siembra inicial y entrega un requestId UUID válido.' }, { status: 400, headers });
  }
  let productIds: string[] | undefined;
  if (body.productIds !== undefined) {
    if (!Array.isArray(body.productIds) || body.productIds.length > 20000 || !body.productIds.every((id: unknown) => typeof id === 'string' && UUID.test(id))) {
      return NextResponse.json({ error: 'productIds debe ser una lista válida de UUID.' }, { status: 400, headers });
    }
    productIds = body.productIds;
  }
  const payload: Record<string, unknown> = { mode: 'execute', requestId: body.requestId };
  if (productIds && productIds.length) payload.productIds = productIds;
  else payload.confirmAll = body.confirmAll === true;
  if (!payload.productIds && payload.confirmAll !== true) {
    return NextResponse.json({ error: 'Indica productIds o confirma confirmAll=true.' }, { status: 400, headers });
  }

  const { data, error } = await context.supabase.rpc('motil_seed_central_opening_from_laudus_v1', {
    p_org: context.organizationId, p_actor: context.userId, p_payload: payload,
  });
  if (!error) return NextResponse.json({ result: data }, { headers });
  const status = error.message === 'not_authorized' ? 403
    : ['seed_scope_confirmation_required', 'invalid_product_ids', 'seed_request_id_required'].includes(error.message) ? 400 : 409;
  const message = error.message === 'not_authorized'
    ? 'Solo la jefatura de Bodega Central con apertura directa vigente puede confirmar la siembra inicial.'
    : 'La siembra no se ejecutó y la transacción no dejó cambios parciales. Revisa el detalle: ' + error.message;
  return NextResponse.json({ error: message }, { status, headers });
}
