import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { isCanonicalPurchaseId, receiptEvidenceState } from '@/lib/procurement/order-receipt-evidence.mjs';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control':'private, no-store' };

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.FIN_COMPRAS);
  const permitted = access.authorized ? access : await requireModuleAccess(request, MODULE_KEYS.FIN_FINANZAS);
  if (!permitted.authorized) return permitted.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (context.userId!==permitted.user.id || context.organizationId!==permitted.organizationId) {
    return NextResponse.json({error:'Organización no disponible.'},{status:403,headers});
  }
  const ids=request.nextUrl.searchParams.getAll('orden');
  if(ids.length!==1||!isCanonicalPurchaseId(ids[0])) return NextResponse.json({error:'Orden no válida.'},{status:400,headers});
  try {
    const id=ids[0];
    const {data,error}=await context.supabase.from('procurement_receipt_coverage_v1')
      .select('order_number,order_origin,receipt_count,pending_qty::text,ordered_qty::text,received_qty::text,last_received_at')
      .eq('organization_id',context.organizationId).eq('purchase_order_id',id).maybeSingle();
    if (error) throw error;
    const state=receiptEvidenceState(data);
    const hasReceipts=state==='partial'||state==='recorded_unconfirmed'||state==='recorded_no_pending';
    const receipts=hasReceipts?await context.supabase.schema('canonical').from('goods_receipts')
      .select('id,receipt_number,received_at,status',{count:'exact'})
      .eq('organization_id',context.organizationId).eq('purchase_order_id',id)
      .order('received_at',{ascending:false,nullsFirst:false}).order('id').limit(10):null;
    if(receipts&&(receipts.error||receipts.count===null||!receipts.data?.length)) throw new Error('receipt references');
    const verifiedNative = state!=='not_verified';
    return NextResponse.json({readOnly:true, state, orderNumber:verifiedNative?data?.order_number??null:null,
      lastReceivedAt:verifiedNative&&state!=='not_linked'?data?.last_received_at??null:null,
      receipts:receipts?.data??[], receiptTotal:receipts?.count??0},{headers});
  } catch {
    return NextResponse.json({error:'No se pudo consultar el respaldo de recepción.'},{status:503,headers});
  }
}
