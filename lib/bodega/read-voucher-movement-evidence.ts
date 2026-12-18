import 'server-only';

import type {OrganizationSuccessContext} from '@/lib/api/organization-context';
import {uuid} from '@/lib/bodega/voucher-input.mjs';
import {voucherMovementEvidence,type VoucherIssueCase} from './voucher-movement-evidence.mjs';

export async function readVoucherMovementEvidence(db:OrganizationSuccessContext['supabase'],org:string,voucher:VoucherIssueCase) {
  try {
    if (!uuid(voucher.id)||!uuid(voucher.warehouseId)||voucher.lines.length>15) return null;
    const limit=100;
    const events=await db.from('warehouse_consumption_voucher_events')
      .select('id,lineId:payload->>lineId,eventQuantity:payload->>quantity,movementId:stock_movement_id',{count:'exact'})
      .eq('organization_id',org).eq('voucher_id',voucher.id).eq('action','deliver')
      .order('id').limit(limit+1);
    if (events.error||!events.data||events.count!==events.data.length||events.data.length>limit) return null;
    const rawIds=events.data.map(row=>row.movementId).filter(id=>id!==null);
    if (!rawIds.every(uuid)) return null;
    const ids=[...new Set(rawIds)];
    const moves=ids.length?await db.from('stock_movements')
      .select('id,quantity:quantity::text,voucherId:reference_id,kind:movement_type,refDoc:reference_doc,workOrderId:work_order_id,productId:canonical_product_id,position:warehouse_stock!inner(warehouseId:warehouse_id)',{count:'exact'})
      .eq('organization_id',org).eq('reference_doc','warehouse_consumption_voucher').eq('reference_id',voucher.id)
      .eq('position.organization_id',org).eq('position.warehouse_id',voucher.warehouseId)
      .in('id',ids).order('id').limit(limit+1):{data:[],count:0,error:null};
    if (moves.error||!moves.data||moves.count!==moves.data.length||moves.data.length>limit) return null;
    return voucherMovementEvidence(voucher,events.data,moves.data);
  } catch {
    return null;
  }
}
