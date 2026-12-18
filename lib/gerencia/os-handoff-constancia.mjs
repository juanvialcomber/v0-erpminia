import {parseVoucherFolio} from '../bodega/voucher-queue.mjs';
import {uuid} from '../bodega/voucher-input.mjs';

export function handoffConstanciaInput(value) {
  if (!value||value.confirmed!==true||!uuid(value.requestId)) return null;
  if (value.caseKey==='com02') {
    const folio=parseVoucherFolio(value.folio);
    return folio&&value.reference==null?{caseKey:value.caseKey,requestId:value.requestId,folio,reference:null}:null;
  }
  if (value.caseKey!=='servicio'||value.folio!=null||typeof value.reference!=='string') return null;
  const reference=value.reference.trim();
  if ([...reference].length<3||[...reference].length>180||/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|https?:\/\//iu.test(reference)) return null;
  return {caseKey:value.caseKey,requestId:value.requestId,folio:null,reference};
}
