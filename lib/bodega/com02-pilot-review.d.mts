import type {VoucherWorkOrderEvidence} from './voucher-work-order-evidence.mjs';
type Movement = {state:'unavailable'|'not_linked'}|{state:'recorded';quantity:string;issueCount:number;withoutIssueCount:number};
type NonReview = {state:'unavailable'|'not_found'|'training'|'outside_central'|'closed_without_acceptance'};
type Review = {state:'review';workOrder:VoucherWorkOrderEvidence;receiver:string|null;lines:Array<{
  id:string;sku:string|null;name:string|null;unit:string|null;requested:string|null;recorded:string|null;pending:boolean;movement:Movement|null;
}>};
export function com02PilotReview(payload:unknown, folio:string):NonReview|Review;
