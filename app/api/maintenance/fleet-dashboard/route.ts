export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { groupPermittedForMode } from '@/lib/messages/whatsapp-operational-projection.mjs';
import { resolveWorkshopHeadScope } from '@/lib/maintenance/workshop-site-scope';
import { loadFleetDashboard } from '@/lib/maintenance/fleet-dashboard.mjs';

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId || access.user?.id !== context.userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  }
  try {
    // Mixed Grupo 2 messages are not safely separable by faena, as in the existing maintenance WhatsApp route.
    const scope=await resolveWorkshopHeadScope(context);
    const policy=scope.isWorkshopHead?null:(group: Parameters<typeof groupPermittedForMode>[0])=>groupPermittedForMode(group,'maintenance');
    const result = await loadFleetDashboard(context.supabase, context.organizationId, Date.now(), policy, !scope.isWorkshopHead);
    if (!result) return NextResponse.json({ error: 'El maestro de activos no pudo verificarse completo.' }, { status: 503 });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'No fue posible consultar la flota.' }, { status: 503 });
  }
}
