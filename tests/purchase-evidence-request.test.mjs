import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseEvidenceRequest} from '../lib/finance/purchase-evidence-request.mjs';

const source={orderId:'29503',invoiceId:'49312',orderNumber:null,invoiceNumber:'55',supplier:'Proveedor de prueba',balance:'12.345',currency:'CLP'};
test('service case requests conformity, not a Bodega receipt or payment authorization',()=>{
  const text=purchaseEvidenceRequest({...source,kind:'service'});
  assert.match(text,/Factura 55 \(ID Laudus 49312\)/);
  assert.match(text,/OC ID interno Laudus 29503/);
  assert.match(text,/conformidad del área solicitante/);
  assert.match(text,/no confirma recepción ni autoriza pagos/);
  assert.doesNotMatch(text,/Bodega|12\.345|CLP/);
});
test('materials and unspecified requests preserve the two possible evidence paths',()=>{
  assert.match(purchaseEvidenceRequest({...source,kind:'materials'}),/comprobante de recepción de Bodega/);
  assert.match(purchaseEvidenceRequest({...source,kind:'unspecified'}),/materiales, servicio o ambos/);
});
test('no invented folio and no line breaks from documentary labels',()=>{
  const text=purchaseEvidenceRequest({...source,kind:'service',supplier:'Proveedor\n   de prueba\u202e',invoiceNumber:null,orderNumber:null});
  assert.match(text,/Factura ID Laudus 49312 · OC ID interno Laudus 29503 · Proveedor de prueba/);
  assert.doesNotMatch(text,/\u202e|null|undefined/);
});
