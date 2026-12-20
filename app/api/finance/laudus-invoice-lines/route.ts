import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { isLaudusOrderId } from '@/lib/finance/laudus-order-trace.mjs';
import { reviewedLaudusServiceEvidence } from '@/lib/finance/laudus-service-evidence.mjs';
import { LAUDUS_LINE_PREVIEW_LIMIT, sourceInvoiceLinePreview } from '@/lib/finance/laudus-invoice-lines.mjs';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};

export async function GET(request:NextRequest) {
  const access=await requireModuleAccess(request,MODULE_KEYS.FIN_FINANZAS);
  if(!access.authorized)return access.response;
  const context=await getOrganizationContext(request);
  if(!context.ok)return context.response;
  const org=context.organizationId;
  if(access.organizationId!==org||access.user.id!==context.userId){
    return NextResponse.json({error:'Organización no disponible.'},{status:403,headers});
  }
  const ids=request.nextUrl.searchParams.getAll('invoiceId');
  if(ids.length!==1||!isLaudusOrderId(ids[0])){
    return NextResponse.json({error:'ID interno de factura Laudus no válido.'},{status:400,headers});
  }
  const invoiceId=ids[0];
  try {
    const db=context.supabase.schema('integration');
    const invoice=await db.from('laudus_purchase_invoices').select('source_id,warehouse_name,doc_number,supplier_external_id')
      .eq('organization_id',org).eq('external_id',invoiceId).maybeSingle();
    if(invoice.error)throw invoice.error;
    if(!invoice.data)return NextResponse.json({error:'Factura no encontrada por ID interno.'},{status:404,headers});
    if(!invoice.data.source_id)throw new Error('Fuente no identificada');
    const lines=await db.from('laudus_purchase_invoice_lines')
      .select('description,quantity::text,unit',{count:'exact'})
      .eq('organization_id',org).eq('source_id',invoice.data.source_id).eq('invoice_external_id',invoiceId)
      .order('line_external_key',{nullsFirst:false}).order('id').limit(LAUDUS_LINE_PREVIEW_LIMIT);
    if(lines.error||lines.count===null||!lines.data)throw new Error('Partidas no disponibles');
    const preview=sourceInvoiceLinePreview(lines.data,lines.count);
    return NextResponse.json({
      invoiceId,readOnly:true,
      serviceEvidence:reviewedLaudusServiceEvidence(org,invoiceId,invoice.data,preview),
      sourceWarehouse:typeof invoice.data.warehouse_name==='string'?invoice.data.warehouse_name.trim().slice(0,100)||null:null,
      ...preview,
    },{headers});
  }catch{
    return NextResponse.json({error:'No fue posible verificar las partidas de origen. No significa que no existan.'},{status:503,headers});
  }
}
