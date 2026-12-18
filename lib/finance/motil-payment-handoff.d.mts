export type NativeInvoice = {id:string;order_id:string;invoice_number:string;status:string;replaces_invoice_id:string|null};
export type NativeMatch = {invoice_id:string;order_id:string;order_number:string|null;currency:string|null;match_status:string;line_count:number|string;matched_line_count:number|string;pending_receipt_line_count:number|string};
export type NativeMatchException = {invoice_id:string;exception_type:string;status:string};
export type NativePaymentCase = {invoiceId:string;invoiceNumber:string;orderNumber:string|null;stage:'correction'|'exception'|'receipt'|'unverified'|'approval';label:string;owner:string;detail:string};
export function buildMotilPaymentHandoff(invoices:NativeInvoice[],matches:NativeMatch[],openExceptions:NativeMatchException[]):NativePaymentCase[];
