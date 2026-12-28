export const dynamic='force-dynamic';
import {NextRequest,NextResponse} from 'next/server';
import {MODULE_KEYS,requireModuleAccess} from '@/lib/api/module-access';
import {voucherContext} from '@/lib/bodega/voucher-context';
import {uuid} from '@/lib/bodega/voucher-input.mjs';
import {workOrderVoucherDecision} from '@/lib/bodega/work-order-voucher-decision.mjs';
import {readReplenishmentEvidence} from '@/lib/bodega/replenishment-evidence';

const headers={'Cache-Control':'private, no-store'};
const fail=(status:number,error:string)=>NextResponse.json({error},{status,headers});
const limit=100;
function complete<T>(result:{data:T[]|null;error:unknown;count:number|null}){
  if(result.error||!result.data||result.count!==result.data.length||result.data.length>limit)throw new Error('Incomplete exact reading');
  return result.data;
}

export async function GET(request:NextRequest){
  const access=await requireModuleAccess(request,MODULE_KEYS.BODEGA_INVENTARIO);
  if(!access.authorized)return access.response;
  const gate=await voucherContext(request);
  if(!gate.ok)return gate.response;
  const {context,access:voucherAccess,settings}=gate;
  if(access.organizationId!==context.organizationId||access.user.id!==context.userId||
    !voucherAccess.can_approve&&!voucherAccess.can_deliver)return fail(403,'La revisión de vales de la OT requiere autorización vigente de Bodega.');
  const ids=request.nextUrl.searchParams.getAll('requirementId');
  if(ids.length!==1||!uuid(ids[0]))return fail(400,'Selecciona el requerimiento exacto de una OT.');
  const org=context.organizationId,db=context.supabase,requirementId=ids[0];
  try{
    const [warehouse,requirement]=await Promise.all([
      db.from('warehouses').select('id').eq('organization_id',org).eq('code','002').maybeSingle(),
      db.from('work_order_material_requirements').select('id,work_order_id,canonical_product_id,status,requested:quantity_required::text,shortage:quantity_shortage::text')
        .eq('organization_id',org).eq('id',requirementId).maybeSingle(),
    ]);
    if(warehouse.error||requirement.error||!warehouse.data)throw new Error('Source unavailable');
    if(!requirement.data)return fail(404,'Requerimiento MOTIL no disponible.');
    const req=requirement.data, wh=warehouse.data.id, productId=req.canonical_product_id,ot=req.work_order_id;
    const [order,product,reqPeers]=await Promise.all([
      db.from('maintenance_work_orders').select('id,work_order_number,created_by,status').eq('organization_id',org).eq('id',ot).maybeSingle(),
      db.from('canonical_products_v1').select('id,product_code,name,unit,is_active,validation_status').eq('organization_id',org).eq('id',productId).maybeSingle(),
      db.from('work_order_material_requirements').select('id',{count:'exact',head:true}).eq('organization_id',org)
        .eq('work_order_id',ot).eq('canonical_product_id',productId).neq('status','cancelled'),
    ]);
    if(order.error||product.error||reqPeers.error||reqPeers.count===null)throw new Error('Scope unavailable');
    if(!order.data||!product.data)return fail(404,'Identidad de OT y material no verificable.');
    if(reqPeers.count>1)return fail(409,'Hay más de un requerimiento activo de este material en la OT. No se puede atribuir la entrega a uno de ellos.');
    const now=Date.now();
    const [reading,selected,stock]=await Promise.all([
      db.from('warehouse_consumption_vouchers').select('id,folio:folio::text,work_order_id,expires_at,status,lines:warehouse_consumption_voucher_lines!inner(id,canonical_product_id,unit,requested:quantity::text,delivered:delivered::text)',{count:'exact'})
        .eq('organization_id',org).eq('warehouse_id',wh).eq('work_order_id',ot).eq('lines.canonical_product_id',productId)
        .order('created_at',{ascending:false}).order('id').limit(limit+1),
      db.from('motil_central_voucher_pilot_status_v1').select('canonical_product_id,count_id,verified')
        .eq('organization_id',org).eq('warehouse_id',wh).maybeSingle(),
      db.from('bodega_motil_pilot_stock_v1').select('count_id,unit:unit_of_measure,onHand:quantity_on_hand::text,reserved:quantity_reserved::text,available:quantity_available::text')
        .eq('organization_id',org).eq('warehouse_id',wh).eq('canonical_product_id',productId).maybeSingle(),
    ]);
    // A not-yet-applied pilot must display missing authority, not a synthetic
    // zero or a balance read from another product or from Laudus.
    if(selected.error&&!['PGRST205','42P01'].includes(selected.error.code))throw selected.error;
    if(stock.error&&!['PGRST205','42P01'].includes(stock.error.code))throw stock.error;
    const vouchers=complete(reading);
    const voucherIds=vouchers.map(row=>row.id);
    const [posted,pending]=voucherIds.length?await Promise.all([
      db.from('bodega_motil_movement_book_v1').select('stock_movement_id,reference_id,unit:unit_of_measure,quantity:physical_quantity::text',{count:'exact'})
        .eq('organization_id',org).eq('warehouse_id',wh).eq('canonical_product_id',productId)
        .eq('posting_state','posted').eq('movement_kind','delivery').eq('reference_doc','warehouse_consumption_voucher')
        .in('reference_id',voucherIds).order('id').limit(limit+1),
      db.from('warehouse_voucher_stock_reconciliation_queue').select('id,voucher_id,voucher_line_id,unit,quantity:quantity::text',{count:'exact'})
        .eq('organization_id',org).eq('warehouse_id',wh).eq('canonical_product_id',productId)
        .eq('status','pending').in('voucher_id',voucherIds).order('id').limit(limit+1),
    ]):[{data:[],error:null,count:0},{data:[],error:null,count:0}];
    const decision=workOrderVoucherDecision({requirement:req,order:order.data,product:product.data,selection:selected.data,stock:stock.data,
      vouchers,movements:complete(posted),pending:complete(pending),deliveryEnabled:settings.deliveries_enabled===true,now});
    // Cross-read only the existing OT/material/requirement chain. Receipt evidence is never a stock posting or attribution to an individual voucher.
    const receiptTrail=decision.values&&reqPeers.count===1 ? (await readReplenishmentEvidence(context,[{
      id:req.id,workOrderId:ot,productId,orderStatus:order.data.status,status:req.status,shortage:req.shortage,unit:product.data.unit,
    }],{includeTrace:true})).get(req.id)??null : null;
    return NextResponse.json({
      requirementId,workOrder:order.data.work_order_number,productId,productCode:product.data.product_code,productName:product.data.name,
      decision,receiptTrail,checkedAt:new Date(now).toISOString(),
    },{headers});
  }catch{
    return fail(503,'No se pudo confirmar el saldo ni la entrega para esta OT y material. No se consultó otra bodega.');
  }
}
