export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getMaintenanceWorkOrderCreationCapability } from '@/lib/maintenance/work-order-create-access';
import { generatePreventivePreview } from '@/lib/maintenance/generate-preventive-preview';

export async function POST(request: NextRequest, contextRoute: { params: Promise<{ id: string }> }) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const creationCapability = await getMaintenanceWorkOrderCreationCapability(context);
  if (!creationCapability.canCreate) return NextResponse.json({ error: 'Tu cargo no puede generar OT preventivas.' }, { status: 403 });

  try {
    const { id } = await contextRoute.params;
    const body = await request.json().catch(() => ({}));
    const assignee=typeof body?.assignedPersonId==='string'?body.assignedPersonId.trim():null;
    return generatePreventivePreview(context,id,assignee,false);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo generar la orden desde el plan';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
