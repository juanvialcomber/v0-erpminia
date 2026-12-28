import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { describeReplenishment, isReplenishmentCandidate, type RequirementEvidence, type IntakeEvidence, type PurchaseLineEvidence, type ReceiptLineEvidence } from './replenishment-review.mjs';

function one<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value.length === 1 ? value[0] : null) : value;
}

export async function readReplenishmentEvidence(context: OrganizationSuccessContext, all: RequirementEvidence[], options:{includeTrace?:boolean}={}) {
  const candidates = all.filter(row=>isReplenishmentCandidate(row,options));
  const byId = new Map<string, NonNullable<ReturnType<typeof describeReplenishment>>>();
  const db = context.supabase;
  const org = context.organizationId;
  for (let offset = 0; offset < candidates.length; offset += 30) {
    const batch = candidates.slice(offset, offset + 30);
    const limit = 200;
    try {
      const lines = await db.from('procurement_intake_request_lines').select(
        'id,requirementId:material_requirement_id,productId:canonical_product_id,requestId:intake_request_id,unit,request:procurement_intake_requests(workOrderId:work_order_id,status,number:request_number,scope:evidence_scope)',
        { count: 'exact' },
      ).eq('organization_id', org).eq('request.organization_id', org)
        .in('material_requirement_id', batch.map(row => row.id)).order('id').limit(limit);
      if (lines.error || !lines.data || lines.count !== lines.data.length) throw new Error('intake evidence');
      const intake: IntakeEvidence[] = lines.data.map(row => ({ ...row, request: one(row.request) }));
      const operationalIds = intake.filter(row => row.request?.scope === 'operational' && row.request.status !== 'cancelled').map(row => row.id);
      const orders = operationalIds.length ? await db.from('procurement_operational_order_lines').select(
        'id,orderId:order_id,intakeLineId:intake_line_id,productId:canonical_product_id,unit,ordered:quantity_ordered::text,order:procurement_operational_orders(requestId:intake_request_id,workOrderId:work_order_id,status,number:order_number)',
        { count: 'exact' },
      ).eq('organization_id', org).eq('order.organization_id', org)
        .in('intake_line_id', operationalIds).order('id').limit(limit) : {data:[],count:0,error:null};
      if (orders.error || !orders.data || orders.count !== orders.data.length) throw new Error('order evidence');
      const orderLines: PurchaseLineEvidence[] = orders.data.map(row => ({ ...row, order: one(row.order) }));
      const receipts = orderLines.length ? await db.from('procurement_operational_receipt_lines').select(
        'id,receiptId:receipt_id,orderLineId:order_line_id,productId:canonical_product_id,accepted:quantity_accepted::text,received:quantity_received::text,rejected:quantity_rejected::text,receipt:procurement_operational_receipts(id,orderId:order_id,number:receipt_number,receivedAt:received_at)',
        { count: 'exact' },
      ).eq('organization_id', org).eq('receipt.organization_id', org)
        .in('order_line_id', orderLines.map(row => row.id)).order('id').limit(limit) : {data:[],count:0,error:null};
      if (receipts.error || !receipts.data || receipts.count !== receipts.data.length) throw new Error('receipt evidence');
      const receiptLines: ReceiptLineEvidence[] = receipts.data.map(row => ({ ...row, receipt: one(row.receipt) }));
      for (const row of batch) {
        const evidence = describeReplenishment(row, intake, orderLines, receiptLines,options);
        if (evidence) byId.set(row.id, evidence);
      }
    } catch {
      for (const row of batch) {
        const evidence = describeReplenishment(row, null, null, null,options);
        if (evidence) byId.set(row.id, evidence);
      }
    }
  }
  return byId;
}
