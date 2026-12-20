export function voucherLineProgress(exactRequested:unknown,exactDelivered:unknown):{
 requested:string;delivered:string;remaining:string;state:'complete'|'pending'|'partial';
}|null;
export function checkVoucherDeliveryQuantity(input:unknown,exactRequested:unknown,exactDelivered:unknown):'invalid'|'unchecked'|'too_much'|'ok';
