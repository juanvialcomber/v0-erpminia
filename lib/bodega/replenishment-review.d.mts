export type Replenishment = {
  state: 'unavailable'|'review'|'not_linked'|'requested'|'ordered'|'receipt_partial'|'receipt_complete';
  receiptLines?: Array<{id:string; receiptNumber:string; receivedAt:string; received:string; accepted:string; rejected:string}>;
  requestNumber: string|null; orderNumber?: string|null; accepted: string|null; unit: string|null; ordered: string|null;
};
export type RequirementEvidence = {id:string; workOrderId:string; productId:string; orderStatus:string|null; status:string|null; shortage:string|number|null; unit?:string|null};
export type IntakeEvidence = {id:string; requirementId:string; productId:string; requestId:string; unit:string|null; request:{scope:string|null; workOrderId:string; status:string|null; number:string|null}|null};
export type PurchaseLineEvidence = {id:string; orderId:string; intakeLineId:string; productId:string; unit:string|null; ordered:string; order:{requestId:string; workOrderId?:string|null; status:string|null; number:string|null}|null};
export type ReceiptLineEvidence = {id:string; orderLineId:string; productId:string; accepted:string; received:string; receiptId?:string; rejected?:string; receipt:{orderId:string; id?:string; number?:string|null; receivedAt?:string|null}|null};
export function isReplenishmentCandidate(row: RequirementEvidence, options?:{includeTrace?:boolean}): boolean;
export function describeReplenishment(row: RequirementEvidence, lines:IntakeEvidence[]|null, orders:PurchaseLineEvidence[]|null, receipts:ReceiptLineEvidence[]|null, options?:{includeTrace?:boolean}): Replenishment|null;
export function replenishmentWindow(due:string|null,today:string): 'overdue'|'this_week'|'later'|'undated';
