export const dynamic = 'force-dynamic';

import { NextRequest } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { handlePersistentOperationalDomainAssistant } from '@/lib/intelligence/persistent-operational-domain-assistant';

async function handle(request: NextRequest) {
  const procurementAccess = await requireModuleAccess(request, MODULE_KEYS.FIN_COMPRAS);
  if (!procurementAccess.authorized) return procurementAccess.response;

  const inventoryAccess = await requireModuleAccess(request, MODULE_KEYS.BODEGA_INVENTARIO);
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (procurementAccess.user.id!==context.userId || procurementAccess.organizationId!==context.organizationId) {
    return Response.json({error:'No se pudo verificar tu organización.'},{status:403,headers:{'Cache-Control':'private, no-store'}});
  }

  const canReadInventory = inventoryAccess.authorized && inventoryAccess.user.id === context.userId && inventoryAccess.organizationId === context.organizationId;
  return handlePersistentOperationalDomainAssistant({
    request,
    context,
    domain: 'procurement',
    allowedDomains: canReadInventory ? ['procurement', 'inventory'] : ['procurement'],
  });
}

export const GET = handle;
export const POST = handle;
