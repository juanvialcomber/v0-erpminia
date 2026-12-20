import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { assembleLaudusOrderInvoices, exactInvoiceOrderIds, isLaudusOrderId, type Origin } from '@/lib/finance/laudus-order-trace.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const traceFields = 'invoiceId:invoice_external_id,orderId:purchase_order_external_id,guideId:waybill_external_id,guideNumber:waybill_number::text,status:resolution_status';
const traceLimit = 400;
const invoiceLimit = 25;

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.FIN_FINANZAS);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const org = context.organizationId;
  if (access.user.id !== context.userId || access.organizationId !== org) {
    return NextResponse.json({ error: 'Organización no disponible.' }, { status: 403, headers });
  }
  const invoiceIdsRequested = request.nextUrl.searchParams.getAll('invoiceId');
  const ids = request.nextUrl.searchParams.getAll('id');
  if (invoiceIdsRequested.length) {
    if (ids.length || invoiceIdsRequested.length !== 1 || !isLaudusOrderId(invoiceIdsRequested[0])) {
      return NextResponse.json({ error: 'Usa un solo ID interno de factura Laudus.' }, { status: 400, headers });
    }
    const invoiceId = invoiceIdsRequested[0];
    try {
      const invoice = await context.supabase.schema('integration').from('laudus_purchase_invoices')
        .select('id:external_id,number:doc_number').eq('organization_id', org).eq('external_id', invoiceId).maybeSingle();
      if (invoice.error) throw invoice.error;
      if (!invoice.data) return NextResponse.json({ error: 'Factura no encontrada por ID interno en esta organización.' }, { status: 404, headers });
      const trace = await context.supabase.from('motil_laudus_order_trace_service_v1')
        .select(traceFields,{ count:'exact' }).eq('organization_id', org).eq('invoice_external_id', invoiceId)
        .order('origin_step').order('purchase_order_external_id').limit(traceLimit);
      if (trace.error && ['PGRST205','42P01'].includes(trace.error.code)) {
        return NextResponse.json({ error:'Falta habilitar la consulta de trazabilidad de OC Laudus.' }, { status:503, headers });
      }
      if (trace.error || trace.count === null || trace.count !== trace.data?.length) throw new Error('incomplete invoice trace');
      const orderIds = exactInvoiceOrderIds(invoiceId, trace.data as Origin[]);
      if (orderIds.length > invoiceLimit) throw new Error('too many origins');
      return NextResponse.json({ invoice:invoice.data, orderIds, readOnly:true }, { headers });
    } catch {
      return NextResponse.json({ error:'No pudimos verificar todos los orígenes de la factura. No significa que no existan.' }, { status:503, headers });
    }
  }

  if (ids.length !== 1 || !isLaudusOrderId(ids[0])) {
    return NextResponse.json({ error: 'Ingresa el ID interno de la OC Laudus.' }, { status: 400, headers });
  }
  const id = ids[0];
  try {
    const db = context.supabase.schema('integration');
    const order = await db.from('laudus_purchase_orders')
      .select('id:external_id,number:order_number,supplier:supplier_name,issuedAt:issued_date,total:total_amount::text,currency,syncedAt:synced_at,canonicalId:canonical_purchase_order_id')
      .eq('organization_id', org).eq('external_id', id).maybeSingle();
    if (order.error) throw order.error;
    if (!order.data) return NextResponse.json({ error: 'No encontramos ese ID en las OC Laudus de tu organización.' }, { status: 404, headers });

    const linked = await context.supabase.from('motil_laudus_order_trace_service_v1').select(traceFields, { count: 'exact' })
      .eq('organization_id', org).eq('purchase_order_external_id', id).eq('resolution_status', 'exact_purchase_order')
      .order('invoice_external_id').limit(traceLimit);
    if (linked.error && ['PGRST205', '42P01'].includes(linked.error.code)) {
      return NextResponse.json({ error: 'Falta habilitar la consulta de trazabilidad de OC Laudus.' }, { status: 503, headers });
    }
    if (linked.error || linked.count === null || linked.count !== linked.data?.length) throw new Error('incomplete order traces');
    const invoiceIds = [...new Set((linked.data as Origin[]).map(row => row.invoiceId).filter(Boolean))];
    if (invoiceIds.length > invoiceLimit) throw new Error('invoice limit');
    if (!invoiceIds.length) return NextResponse.json({ order: order.data, invoices: [], readOnly: true }, { headers });

    const [origins, invoices, payments] = await Promise.all([
      context.supabase.from('motil_laudus_order_trace_service_v1').select(traceFields, { count: 'exact' })
        .eq('organization_id', org).in('invoice_external_id', invoiceIds)
        .order('invoice_external_id').order('origin_step').limit(traceLimit),
      db.from('laudus_purchase_invoices').select('id:external_id,number:doc_number,issuedAt:issued_date,currency,total:total_amount::text')
        .eq('organization_id', org).in('external_id', invoiceIds).limit(invoiceLimit + 1),
      db.from('laudus_purchase_invoice_payment_status_v1').select('id:purchase_invoice_external_id,currency,paid:paid_amount::text,outstanding:outstanding_amount::text,paymentCount:payment_count,status:payment_status,lastPaymentAt:last_payment_at')
        .eq('organization_id', org).in('purchase_invoice_external_id', invoiceIds).limit(invoiceLimit + 1),
    ]);
    if (origins.error || origins.count === null || origins.count !== origins.data?.length ||
        invoices.error || !invoices.data || invoices.data.length > invoiceLimit ||
        payments.error || !payments.data || payments.data.length > invoiceLimit) throw new Error('incomplete invoice traces');
    if (new Set(invoices.data.map(row => row.id)).size !== invoices.data.length ||
        new Set(payments.data.map(row => row.id)).size !== payments.data.length) throw new Error('ambiguous invoice snapshots');

    // A canonical order reference is not an operational order or a Bodega receipt.
    return NextResponse.json({
      order: order.data,
      invoices: assembleLaudusOrderInvoices(id, linked.data as Origin[], origins.data as Origin[], invoices.data, payments.data),
      readOnly: true,
    }, { headers });
  } catch {
    return NextResponse.json({ error: 'No pudimos verificar toda la evidencia de esta OC Laudus. No significa que no exista.' }, { status: 503, headers });
  }
}
