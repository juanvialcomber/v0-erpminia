import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { uuid } from '@/lib/bodega/voucher-input.mjs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.user.id !== context.userId || access.organizationId !== context.organizationId)
    return NextResponse.json({ error: 'Organización no disponible.' }, { status: 403, headers });

  const body = await request.json().catch(() => null);
  if (!uuid(body?.productId) || !uuid(body?.countId) || body?.confirmed !== true)
    return NextResponse.json({ error: 'Confirma el material y su apertura publicada.' }, { status: 400, headers });

  const { error } = await context.supabase.rpc('motil_select_central_voucher_pilot_v1', {
    p_org: context.organizationId, p_actor: context.userId, p_product: body.productId, p_count: body.countId,
  });
  if (!error) return NextResponse.json({ selected: true }, { headers });
  const errors: Record<string, string> = {
    not_authorized: 'Solo la jefatura autorizada de Bodega Central puede activar el material.',
    central_voucher_pilot_already_selected: 'Ya hay un material activo. Este piloto permite solo uno.',
    central_voucher_opening_unverified: 'La apertura y el saldo MOTIL no cuadran, o hay entregas pendientes desde el conteo. Revisa el libro de movimientos.',
  };
  return NextResponse.json({ error: errors[error.message] || 'El piloto no está disponible. No se cambió el saldo.' }, {
    status: error.message === 'not_authorized' ? 403 : errors[error.message] ? 409 : 503, headers,
  });
}
