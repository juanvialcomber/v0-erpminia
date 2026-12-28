export type VoucherAttempt={fingerprint:string;requestId:string;action:string;payload:Record<string,unknown>;uncertain:boolean};
export type VoucherOutcome='committed'|'rejected'|'uncertain';
export function createVoucherAttemptGuard(makeId:()=>string):{
 begin(action:string,payload:Record<string,unknown>):{ok:true;attempt:VoucherAttempt}|{ok:false;reason:'busy'|'uncertain'};
 finish(outcome:VoucherOutcome):void;
 pending():VoucherAttempt|null;
};
export function voucherAttemptOutcome(response:Pick<Response,'ok'|'status'>|null,payload:unknown,attempt:VoucherAttempt):VoucherOutcome;
