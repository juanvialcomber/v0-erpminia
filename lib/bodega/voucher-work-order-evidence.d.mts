export type VoucherWorkOrderEvidence =
  | {state:'not_linked'|'unavailable'}
  | {state:'open'|'historical'|'status_unavailable';id:string;number:string};
export function exactVoucherWorkOrder(workOrderId:unknown,record:unknown):VoucherWorkOrderEvidence;
export function verifiedVoucherWorkOrder(workOrderId:unknown,evidence:unknown):VoucherWorkOrderEvidence;
