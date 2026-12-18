export const REVIEWED_SERVICE_KEYS:Readonly<{invoiceId:'49312';folio:'55';orderId:'29503'}>;
export type LaudusServiceHint={kind:'service';invoiceId:string;orderId:string};
export function reviewedLaudusServiceEvidence(org:unknown,invoiceId:unknown,invoice:unknown,preview:unknown):LaudusServiceHint|null;
export function isReviewedServiceFocus(hint:LaudusServiceHint|null|undefined,invoice:{id:string;number:string|null}|null|undefined,orderId:string):boolean;
