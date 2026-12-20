export function financeLaudusCaseHref(kind:string,internalId:string,search:string|URLSearchParams):string|null;
export function financeConciliationReturnHref(search:string|URLSearchParams):string|null;
export function focusLaudusInvoice<T extends {id:string}>(invoices:T[],invoiceId:string):{
  state:'all'|'missing'|'ambiguous'|'found'; selected:T|null; others:T[];
};
