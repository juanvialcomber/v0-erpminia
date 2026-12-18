export type VoucherIssueLine =
  | {lineId:string;state:'unavailable'|'not_linked'}
  | {lineId:string;state:'recorded';quantity:string;issueCount:number;withoutIssueCount:number};
export type VoucherIssueCase={id:string;warehouseId:string;workOrderId:string|null;lines:Array<{id:string;productId:string;delivered:string|null}>};
export function voucherMovementEvidence(voucher:VoucherIssueCase,events:unknown,movements:unknown):VoucherIssueLine[]|null;
