import {RPR_LAUDUS_KEYS} from '../legal/rpr-contract-dossier.mjs';

const PATAGUA_ORG='2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';
export const REVIEWED_SERVICE_KEYS=RPR_LAUDUS_KEYS;

// This is one reviewed case, not a generic classification by wording or warehouse.
export function reviewedLaudusServiceEvidence(org,invoiceId,invoice,preview) {
  const {invoiceId:expectedId,folio,orderId}=REVIEWED_SERVICE_KEYS;
  if (org!==PATAGUA_ORG||invoiceId!==expectedId||String(invoice?.doc_number)!==folio
      || String(invoice?.supplier_external_id)!=='2006'||preview?.truncated!==false||preview?.total!==9
      || !Array.isArray(preview.rows)||preview.rows.length!==9
      || !preview.rows.every(row=>typeof row?.description==='string'&&row.description.trim().toUpperCase()==='SERVICIOS VARIOS')) return null;
  return {kind:'service',invoiceId,orderId};
}

export function isReviewedServiceFocus(hint,invoice,orderId) {
  return hint?.kind==='service' && !!invoice && hint.invoiceId===invoice.id && hint.orderId===orderId
    && invoice.id===REVIEWED_SERVICE_KEYS.invoiceId && invoice.number===REVIEWED_SERVICE_KEYS.folio
    && orderId===REVIEWED_SERVICE_KEYS.orderId;
}
