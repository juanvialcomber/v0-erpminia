import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { scopedOrderIds } from '@/lib/procurement/scoped-operational-evidence';
import { buildMotilPaymentHandoff, type NativeInvoice, type NativeMatch, type NativeMatchException } from '@/lib/finance/motil-payment-handoff.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control':'private, no-store' };
const batchSize = 50;
const rowLimit = 400;
function batches(ids:string[]) {
  return Array.from({length:Math.ceil(ids.length/batchSize)},(_,index)=>ids.slice(index*batchSize,(index+1)*batchSize));
}
function verified<T>(result:{data:T[]|null;count:number|null;error:unknown}) {
  if(result.error||!result.data||result.data.length!==result.count||result.data.length>rowLimit)
    throw new Error('Cobertura de facturas operativas no verificada');
  return result.data;
}

export async function GET(request:NextRequest) {
  const access=await requireModuleAccess(request,MODULE_KEYS.FIN_FINANZAS);
  if(!access.authorized)return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const org=context.organizationId;
  if(access.organizationId!==org||access.user.id!==context.userId)
    return NextResponse.json({error:'Organización no disponible.'},{status:403,headers});

  try {
    const db=context.supabase;
    const [orderIds,pilot]=await Promise.all([
      scopedOrderIds(db,org),
      db.from('motil_service_pilot_v1').select('order_id').eq('organization_id',org).maybeSingle(),
    ]);
    if(pilot.error&&!['42P01','PGRST205'].includes(pilot.error.code))throw pilot.error;
    const materialOrderIds=orderIds.filter(id=>id!==pilot.data?.order_id);
    const invoices=(await Promise.all(batches(materialOrderIds).map(async ids=>verified<NativeInvoice>(
      await db.from('procurement_supplier_invoices').select('id,order_id,invoice_number,status,replaces_invoice_id',{count:'exact'})
        .eq('organization_id',org).in('order_id',ids).order('id').limit(rowLimit+1)
    )))).flat();
    if(invoices.length>rowLimit||new Set(invoices.map(row=>row.id)).size!==invoices.length)
      throw new Error('Cobertura de facturas operativas fuera de rango');
    const pendingInvoiceIds=invoices.filter(row=>!['approved','cancelled','void'].includes(row.status)).map(row=>row.id);
    const [matchPages,exceptionPages]=await Promise.all([
      Promise.all(batches(pendingInvoiceIds).map(async ids=>verified<NativeMatch>(
        await db.from('procurement_three_way_match_summary_v1')
          .select('invoice_id,order_id,order_number,currency,match_status,line_count,matched_line_count,pending_receipt_line_count',{count:'exact'})
          .eq('organization_id',org).in('invoice_id',ids).order('invoice_id').limit(rowLimit+1)
      ))),
      Promise.all(batches(pendingInvoiceIds).map(async ids=>verified<NativeMatchException>(
        await db.from('procurement_match_exceptions').select('invoice_id,exception_type,status',{count:'exact'})
          .eq('organization_id',org).in('invoice_id',ids).eq('status','open').order('id').limit(rowLimit+1)
      ))),
    ]);
    const rows=buildMotilPaymentHandoff(invoices,matchPages.flat(),exceptionPages.flat());
    if(request.nextUrl.searchParams.get('scope')==='resumen-gerencia'){
      const awaitingApproval=rows.filter(row=>row.stage==='approval').length;
      return NextResponse.json({
        source:'motil_invoice_handoff', total:rows.length, awaitingApproval,
        awaitingReceipt:rows.filter(row=>row.stage==='receipt').length,
        awaitingEvidenceOrCorrection:rows.length-awaitingApproval, generatedAt:new Date().toISOString(),
      },{headers});
    }
    return NextResponse.json({rows,total:rows.length,readOnly:true},{headers});
  } catch {
    return NextResponse.json({error:'No se pudo verificar la bandeja de facturas MOTIL.'},{status:503,headers});
  }
}
