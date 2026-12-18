import {parseVoucherFolio} from '../bodega/voucher-queue.mjs';
import {parsePilotOrderNumber} from './com02-receipt-review.mjs';

export const COM02_CASE_PATH='/dashboard/piloto-com02';

export function com02CaseReferences(folio,oc) {
  return {folio:parseVoucherFolio(folio),oc:parsePilotOrderNumber(oc)};
}

export function com02CaseHref(folio,oc) {
  const refs=com02CaseReferences(folio,oc);
  const query=new URLSearchParams();
  if (refs.folio) query.set('folio',refs.folio);
  if (refs.oc) query.set('oc',refs.oc);
  const search=query.toString();
  return search ? COM02_CASE_PATH+'?'+search : COM02_CASE_PATH;
}
