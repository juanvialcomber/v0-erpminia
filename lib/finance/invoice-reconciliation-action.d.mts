import type {InvoiceDecision,TreasuryDecision,DossierPayable,DossierPayment} from './native-invoice-decision.mjs';
export type InvoiceReconciliationMovement={id:string;date:string;amountClp:string};
export function exactInvoiceReconciliation(operational:InvoiceDecision,treasury:TreasuryDecision,payable:DossierPayable|null,payments:DossierPayment[]):InvoiceReconciliationMovement[];
export function invoiceReconciliationInput(value:unknown):{paymentId:string;bankReference:string}|null;
