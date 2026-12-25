export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { scopedExceptionCount, scopedIntakeCount, scopedInvoiceCount, scopedOrderCount, scopedPayableCount, scopedReceiptCount } from '@/lib/procurement/scoped-operational-evidence';

async function countRows(query: PromiseLike<{ count: number | null; error: { message: string } | null }>) {
  const result = await query;
  if (result.error) throw new Error(result.error.message);
  if (typeof result.count !== 'number' || !Number.isSafeInteger(result.count) || result.count < 0) {
    throw new Error('Cobertura no confirmada');
  }
  return result.count;
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.FIN_COMPRAS);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const {supabase: db, organizationId: org}=context;
  const headers={ 'Cache-Control': 'private, no-store' };
  if (access.organizationId!==org || access.user.id!==context.userId) {
    return NextResponse.json({error:'Organización no disponible.'},{status:403,headers});
  }

  try {
    const [
      purchaseOrders,
      suppliers,
      intakeRequests,
      operationalOrders,
      receipts,
      invoices,
      accountsPayable,
      documents,
      openMatchExceptions,
      excludedTestReceipts,
    ] = await Promise.all([
      countRows(
        context.supabase
          .from('canonical_purchase_orders_current')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', context.organizationId),
      ),
      countRows(
        context.supabase
          .from('canonical_suppliers_v1')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', context.organizationId),
      ),
      countRows(scopedIntakeCount(db, org)),
      countRows(scopedOrderCount(db, org)),
      countRows(scopedReceiptCount(db, org)),
      countRows(scopedInvoiceCount(db, org)),
      countRows(scopedPayableCount(db, org)),
      countRows(
        context.supabase
          .from('module_documents')
          .select('id', { count: 'exact', head: true })
          .eq('organization_id', context.organizationId)
          .eq('module', 'compras')
          .eq('is_active', true)
          .is('deleted_at', null),
      ),
      countRows(scopedExceptionCount(db, org).not('status', 'in', '("resolved","closed")')),
      countRows(scopedReceiptCount(db, org, 'uat')),
    ]);

    return NextResponse.json({
      canonical: {
        purchaseOrders,
        suppliers,
      },
      operational: {
        intakeRequests,
        operationalOrders,
        receipts,
        invoices,
        accountsPayable,
        documents,
        openMatchExceptions,
      },
      evidenceScope: { operationalOnly: true, excludedTestReceipts },
      sourcePolicy: {
        purchaseOrders: 'canonical_purchase_orders_current',
        suppliers: 'canonical_suppliers_v1',
        documents: 'module_documents',
      },
      canEdit: access.canWrite,
    }, {headers});
  } catch (error) {
    console.error('[procurement/overview]', error);
    return NextResponse.json({ error: 'No se pudo verificar el resumen de Compras.' }, { status: 503, headers });
  }
}
