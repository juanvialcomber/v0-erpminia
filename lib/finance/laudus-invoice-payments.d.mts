type Allocation={paymentId:string|null;currency:string|null;applied:string|null};
type PaymentHeader={externalId:string;issuedAt:string|null;deposited:boolean|null};
export const LAUDUS_PAYMENT_PREVIEW_LIMIT:number;
export function sourceInvoicePaymentPreview(allocations:Allocation[],total:number,payments:PaymentHeader[],invoiceCurrency:string|null):{
 total:number;truncated:boolean;rows:{paymentId:string|null;sourceDate:string|null;headerVerified:boolean;depositFlag:boolean|null;currency:string|null;applied:string|null;amountState:'reported'|'amount_missing'|'currency_unverified'}[];
};
export function formatLaudusAppliedAmount(amount:string|null,currency:string|null):string;
