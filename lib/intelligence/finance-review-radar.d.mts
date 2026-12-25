export const FINANCE_RADAR_PROMPT:string;
export const FINANCE_CURRENCY_REVIEW_HREF:string;
export const FINANCE_LAUDUS_CRITICAL_TITLE:string;
export function isFinanceRadarQuestion(question:unknown):boolean;
type Bucket='overdue'|'today'|'week'|'month'|'later'|'undated';
export type FinanceRadar={state:'unavailable'}|{
 state:'available';cutoff:string;sync:string|null;testExcluded:number;invalidDueCount:number;unknownCurrencyCount:number;
 confirmedClpCount:number;confirmationsUnavailable:boolean;
 currencyCases:Array<{id:string;folio:string}>;
 review:Array<{id:string;date:string|null;folio:string;supplier:string;verifiedClp:boolean;bucket:Bucket;amount:string}>;
 currencies:Array<{currency:string;buckets:Record<Bucket,{count:number;amount:string}>}>;
};
export function buildFinanceReviewRadar(cutoff:string,rows:unknown,expected:unknown,sync:unknown,confirmedClpCount?:number,confirmationsUnavailable?:boolean):FinanceRadar;
export function renderFinanceReviewRadar(radar:FinanceRadar):string;
export function financeRadarHref(id:unknown):string|null;
export function financeCurrencyCaseHref(id:unknown):string|null;
export function verifyFinanceRadarLink(ref:{source?:unknown;href?:unknown}|null|undefined):{source:string;href:string;label:string}|null;
