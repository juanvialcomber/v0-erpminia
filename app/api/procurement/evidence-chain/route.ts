export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { scopedInvoiceCount, scopedOrderCount, scopedOrderIds, scopedReceiptCount } from '@/lib/procurement/scoped-operational-evidence';
import { readEvidenceSample, projectOperationalSample, projectLaudusSample } from '@/lib/procurement/evidence-sample.mjs';

type CountResult = { count: number | null; error: { message: string } | null };

async function count(query: PromiseLike<CountResult>) {
  const result = await query;
  if (result.error) throw new Error(result.error.message);
  if (typeof result.count !== 'number' || !Number.isSafeInteger(result.count) || result.count < 0) {
    throw new Error('Cobertura de evidencia no confirmada');
  }
  return result.count;
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.FIN_COMPRAS);
  if (!access.authorized) return access.response;

  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    const db = context.supabase;
    const org = context.organizationId;
    if (access.organizationId!==org || access.user.id!==context.userId) {
      return NextResponse.json({error:'Organización no disponible.'},{status:403,headers:{'Cache-Control':'private, no-store'}});
    }
    const confirmedOrderIds=await scopedOrderIds(db,org);
    const matchStatuses = ['matched', 'exception', 'rejected', 'pending_receipt'] as const;
    const paymentStatuses = ['paid', 'partially_paid', 'unpaid', 'credit_adjustment'] as const;

    const readOperationalCase = async (status: typeof matchStatuses[number]) => {
      if (!confirmedOrderIds.length) return { status, count:0, sample:null };
      const chunks=Array.from({length:Math.ceil(confirmedOrderIds.length/75)},(_,i)=>confirmedOrderIds.slice(i*75,(i+1)*75));
      const pages=await Promise.all(chunks.map(async ids=>{
        const result=await db.from('procurement_three_way_match_summary_v1')
          .select('invoice_id,invoice_number,order_id,order_number,match_status,exception_line_count,pending_receipt_line_count',{count:'exact'})
          .eq('organization_id',org).eq('match_status',status).in('order_id',ids)
          .order('invoice_id').limit(1);
        return readEvidenceSample<Parameters<typeof projectOperationalSample>[0]>(result,
          row=>row.match_status===status&&Boolean(row.invoice_id)&&typeof row.order_id==='string'&&ids.includes(row.order_id));
      }));
      const total=pages.reduce((acc,page)=>acc+page.count,0);
      if(!Number.isSafeInteger(total))throw new Error('Cobertura fuera de rango');
      const row=pages.flatMap(page=>page.row?[page.row]:[]).sort((a,b)=>String(a.invoice_id).localeCompare(String(b.invoice_id)))[0]??null;
      const page={count:total,row};
      if (!page.row) return { status, count: page.count, sample: null };
      let receipt: Parameters<typeof projectOperationalSample>[1] = null;
      if (page.row.order_id) {
        const result = await db.from('procurement_operational_receipts')
          .select('id,order_id,receipt_number,received_at')
          .eq('organization_id', org).eq('order_id', page.row.order_id)
          .order('received_at', { ascending: false, nullsFirst: false }).order('id').limit(1).maybeSingle();
        if (result.error) throw new Error(result.error.message);
        receipt = result.data;
      }
      return { status, count: page.count, sample: projectOperationalSample(page.row, receipt) };
    };

    const readFinancialCase = async (status: typeof paymentStatuses[number]) => {
      const result = await db.from('laudus_purchase_invoice_payment_status_service_v1')
        .select('purchase_invoice_external_id,doc_number,payment_status,currency', { count: 'exact' })
        .eq('organization_id', org).eq('payment_status', status)
        .order('purchase_invoice_external_id').limit(1);
      const page = readEvidenceSample<Parameters<typeof projectLaudusSample>[0]>(result, row => row.payment_status === status && Boolean(row.purchase_invoice_external_id));
      return { status, count: page.count, sample: page.row ? projectLaudusSample(page.row) : null };
    };

    const [
      historicalOrders,
      receivedOrders,
      pendingReceiptOrders,
      operationalOrders,
      operationalReceipts,
      supplierInvoices,
      approvedInvoices,
      rejectedInvoices,
      operationalCases,
      excludedTestReceipts,
      laudusInvoices,
      financialCases,
    ] = await Promise.all([
      count(db.from('procurement_receipt_coverage_v1').select('purchase_order_id', { count: 'exact', head: true }).eq('organization_id', org).eq('receipt_state', 'historical_evidence')),
      count(db.from('procurement_receipt_coverage_v1').select('purchase_order_id', { count: 'exact', head: true }).eq('organization_id', org).eq('receipt_state', 'received')),
      count(db.from('procurement_receipt_coverage_v1').select('purchase_order_id', { count: 'exact', head: true }).eq('organization_id', org).eq('receipt_state', 'pending_receipt')),
      count(scopedOrderCount(db,org)),
      count(scopedReceiptCount(db,org)),
      count(scopedInvoiceCount(db,org)),
      count(scopedInvoiceCount(db,org).eq('status', 'approved')),
      count(scopedInvoiceCount(db,org).eq('status', 'rejected')),
      Promise.all(matchStatuses.map(readOperationalCase)),
      count(scopedReceiptCount(db,org,'uat')),
      count(db.from('laudus_purchase_invoice_payment_status_service_v1').select('purchase_invoice_external_id', { count: 'exact', head: true }).eq('organization_id', org)),
      Promise.all(paymentStatuses.map(readFinancialCase)),
    ]);

    const [matchedThreeWay, exceptionThreeWay, rejectedThreeWay, pendingReceiptThreeWay] = operationalCases.map(row => row.count);
    const [laudusPaid, laudusPartiallyPaid, laudusUnpaid, creditAdjustments] = financialCases.map(row => row.count);

    return NextResponse.json({
      readOnly: true,
      evidenceScope:{operationalOnly:true,excludedTestReceipts},
      samples: { operational: operationalCases, financial: financialCases },
      operational: {
        orders: operationalOrders,
        receipts: operationalReceipts,
        invoices: supplierInvoices,
        invoiceStatus: {
          approved: approvedInvoices,
          rejected: rejectedInvoices,
        },
        threeWay: {
          matched: matchedThreeWay,
          exception: exceptionThreeWay,
          rejected: rejectedThreeWay,
          pendingReceipt: pendingReceiptThreeWay,
        },
      },
      historical: {
        purchaseOrdersReferenceOnly: historicalOrders,
        receivedOperationally: receivedOrders,
        pendingOperationalReceipt: pendingReceiptOrders,
        semantics: 'historical_evidence is contextual evidence only and never proves physical receipt',
      },
      laudus: {
        invoices: laudusInvoices,
        paid: laudusPaid,
        partiallyPaid: laudusPartiallyPaid,
        unpaid: laudusUnpaid,
        creditAdjustments,
        linkage: 'source_wide_only',
        semantics: 'Laudus invoice payment status is financial source evidence and is not deterministically attached to a MOTIL operational order unless an explicit trace exists',
      },
      policy: {
        historicalReceiptPromoted: false,
        automaticPaymentApproval: false,
        automaticCanonicalMutation: false,
        humanReviewRequired: true,
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[procurement/evidence-chain]', error);
    return NextResponse.json({ error: 'No se pudo verificar la cadena de evidencia.' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
