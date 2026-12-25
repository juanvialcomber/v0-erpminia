type ReviewRow = {id:string;kind:string;productId:string|null;entityType?:string};
export type ReviewQueueSummary = {pending:number;loaded:number;mismatches:number;negativeStock:number;missingIdentityVisible:number;externalSourceVisible:number};
export function summarizeReviewQueue(total:number|null,rows:readonly ReviewRow[]):ReviewQueueSummary;
export function reconciliationView(summary:{pending:number}|null|undefined,unavailable:boolean):{pending:number|null;status:'unavailable'|'clear'|'pending'};
