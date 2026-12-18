import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { isLaudusOrderId } from '@/lib/finance/laudus-order-trace.mjs';
import { LAUDUS_PAYMENT_PREVIEW_LIMIT, sourceInvoicePaymentPreview } from '@/lib/finance/laudus-invoice-payments.mjs';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};

export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.FIN_FINANZAS);
  if(!access.authorized)return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const org=context.organizationId;
  if(access.user.id!==context.userId||access.organizationId!==org) {
    return NextResponse.json({error:'Organización no disponible.'},{status:403,headers});
  }
  const ids=request.nextUrl.searchParams.getAll('invoiceId');
  if(ids.length!==1||!isLaudusOrderId(ids[0]))return NextResponse.json({error:'ID interno de factura no válido.'},{status:400,headers});
  const invoiceId=ids[0];
  try{
    const db=context.supabase.schema('integration');
    const invoice=await db.from('laudus_purchase_invoices').select('source_id,currency')
      .eq('organization_id',org).eq('external_id',invoiceId).maybeSingle();
    if(invoice.error)throw invoice.error;
    if(!invoice.data)return NextResponse.json({error:'Factura no encontrada por ID interno.'},{status:404,headers});
    const source=invoice.data.source_id;
    if(!source)throw new Error('Fuente no identificada');
    const allocations=await db.from('laudus_purchase_payment_allocations')
      .select('paymentId:payment_external_id,currency:currency_code,applied:applied_amount::text',{count:'exact'})
      .eq('organization_id',org).eq('source_id',source).eq('purchase_invoice_external_id',invoiceId)
      .order('payment_external_id',{nullsFirst:false}).order('payment_item_id',{nullsFirst:false}).order('id')
      .limit(LAUDUS_PAYMENT_PREVIEW_LIMIT);
    if(allocations.error||allocations.count===null||!allocations.data)throw new Error('Aplicaciones no disponibles');
    const paymentIds=[...new Set(allocations.data.map(row=>row.paymentId).filter(isLaudusOrderId))];
    const paymentHeaders=paymentIds.length?await db.from('laudus_purchase_payments')
      .select('externalId:external_id,issuedAt:issued_date,deposited',{count:'exact'})
      .eq('organization_id',org).eq('source_id',source).in('external_id',paymentIds)
      .order('id').limit(2*LAUDUS_PAYMENT_PREVIEW_LIMIT):{data:[],count:0,error:null};
    if(paymentHeaders.error||paymentHeaders.count===null||paymentHeaders.count!==paymentHeaders.data?.length)throw new Error('Cabeceras no verificables');
    return NextResponse.json({
      invoiceId,readOnly:true,bankReconciliationVerified:false,
      ...sourceInvoicePaymentPreview(allocations.data,allocations.count,paymentHeaders.data,invoice.data.currency),
    },{headers});
  }catch{
    return NextResponse.json({error:'No fue posible verificar las aplicaciones de Laudus. No significa que no existan.'},{status:503,headers});
  }
}
