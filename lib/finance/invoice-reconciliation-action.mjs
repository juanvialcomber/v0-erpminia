import {uuid} from '../bodega/voucher-input.mjs';
import {isCalendarDate} from '../production/stock-reconciliation.mjs';

// Only offer reconciliation against a recorded CLP movement already verified
// by the exact invoice decision. Registering or executing a payment is not an action here.
export function exactInvoiceReconciliation(operational,treasury,payable,payments){
  if(operational?.decision.key!=='treasury'||!treasury?.amounts||!payable||payable.currency!=='CLP'||
    payable.invoice_id!==operational.invoiceId||!['paid_recorded','partial'].includes(treasury.key))return [];
  if(treasury.key==='paid_recorded'&&payable.status!=='paid'||
    treasury.key==='partial'&&payable.status!=='partially_paid')return [];
  const pending=payments.filter(p=>p.reconciled_at===null);
  if(pending.some(p=>p.payable_id!==payable.id||p.currency!=='CLP'||!uuid(p.id)||
    typeof p.amount_exact!=='string'||!/^\d{1,18}(?:\.0{1,2})?$/.test(p.amount_exact)||
    !isCalendarDate(p.payment_date)))return [];
  if(new Set(pending.map(p=>p.id)).size!==pending.length)return [];
  return pending.map(p=>({id:p.id,date:p.payment_date,amountClp:BigInt(p.amount_exact.split('.')[0]).toString()}))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
}

export function invoiceReconciliationInput(value){
  if(!value||typeof value!=='object'||Array.isArray(value)||
    !Object.keys(value).every(key=>['paymentId','bankReference','confirmed'].includes(key))||
    !uuid(value.paymentId)||value.confirmed!==true||typeof value.bankReference!=='string'||
    /[\p{Cc}\p{Cf}]/u.test(value.bankReference))return null;
  const bankReference=value.bankReference.trim();
  if(bankReference.length<1||bankReference.length>240||/^UAT-/i.test(bankReference))return null;
  return {paymentId:value.paymentId.toLowerCase(),bankReference};
}
