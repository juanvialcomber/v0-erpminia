import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { exactCom02Order, parsePilotOrderNumber, projectCom02ReceiptReview } from '@/lib/procurement/com02-receipt-review.mjs';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});

export async function GET(request:NextRequest) {
  const access=await requireModuleAccess(request,MODULE_KEYS.FIN_COMPRAS);
  if (!access.authorized) return access.response;
  const context=await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const {supabase:db,organizationId:org}=context;
  if (org!==access.organizationId || context.userId!==access.user.id) return reply({error:'Organización no disponible.'},403);
  const values=request.nextUrl.searchParams.getAll('oc');
  const number=values.length===1 ? parsePilotOrderNumber(values[0]) : null;
  if (!number) return reply({error:'Ingresa el número exacto de una OC MOTIL.'},400);

  try {
    const candidates=await db.from('procurement_operational_orders')
      .select('id,number:order_number,intake:procurement_intake_requests!inner(organization_id,evidence_scope)',{count:'exact'})
      .eq('organization_id',org).eq('order_number',number)
      .eq('intake.organization_id',org).eq('intake.evidence_scope','operational')
      .order('id').limit(2);
    const selection=exactCom02Order(candidates,number);
    if (selection.state!=='found') return reply({state:selection.state,readOnly:true});

    const order=selection.order;
    const [lines,receipts]=await Promise.all([
      db.from('procurement_operational_order_lines')
        .select('id,orderId:order_id,productId:canonical_product_id,sku:product_code,description,unit,ordered:quantity_ordered::text',{count:'exact'})
        .eq('organization_id',org).eq('order_id',order.id).order('id').limit(101),
      db.from('procurement_operational_receipt_lines')
        .select('id,receiptId:receipt_id,orderLineId:order_line_id,productId:canonical_product_id,received:quantity_received::text,accepted:quantity_accepted::text,rejected:quantity_rejected::text,receipt:procurement_operational_receipts!inner(id,orderId:order_id,number:receipt_number,receivedAt:received_at)',{count:'exact'})
        .eq('organization_id',org).eq('receipt.organization_id',org).eq('receipt.order_id',order.id).order('id').limit(151),
    ]);
    return reply({...projectCom02ReceiptReview(order,lines,receipts),readOnly:true});
  } catch {
    return reply({error:'No se pudo verificar el detalle completo de esta OC.'},503);
  }
}
