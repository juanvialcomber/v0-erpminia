import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {checkVoucherDeliveryQuantity,voucherLineProgress} from '../lib/bodega/voucher-quantity.mjs';

test('partial-voucher quantities preserve the exact smallest unit without float rounding',()=>{
 assert.deepEqual(voucherLineProgress('0.3','0.100001'),
  {requested:'0,3',delivered:'0,100001',remaining:'0,199999',state:'partial'});
 assert.deepEqual(voucherLineProgress('999999999999.999999','999999999999.999998'),
  {requested:'999.999.999.999,999999',delivered:'999.999.999.999,999998',remaining:'0,000001',state:'partial'});
 assert.equal(voucherLineProgress('1.000000','1.000000').state,'complete');
 assert.equal(voucherLineProgress('1','0').state,'pending');
 assert.equal(voucherLineProgress('1','1.000001'),null);
 assert.equal(voucherLineProgress(0.3,0.1),null);
});

test('delivery validation accepts the exact remainder and refuses even one extra micro-unit',()=>{
 assert.equal(checkVoucherDeliveryQuantity('0,199999','0.3','0.100001'),'ok');
 assert.equal(checkVoucherDeliveryQuantity('0.200000','0.3','0.100001'),'too_much');
 for(const bad of ['','0','0,000000','9e-3','0.0000001','-1','9999999999999','01'])assert.equal(checkVoucherDeliveryQuantity(bad,'2','0'),'invalid');
 assert.equal(checkVoucherDeliveryQuantity('1',undefined,undefined),'unchecked');
 assert.equal(checkVoucherDeliveryQuantity('0.000001','999999999999.999999','999999999999.999998'),'ok');
});

test('voucher read loads decimal text and the success notice does not infer stock posting from the checkbox',()=>{
 const api=readFileSync(new URL('../app/api/bodega/vales/route.ts',import.meta.url),'utf8');
 const page=readFileSync(new URL('../app/dashboard/bodega/vales/page.tsx',import.meta.url),'utf8');
 assert.match(api,/quantity_exact:quantity::text,delivered_exact:delivered::text/);
 assert.match(page,/checkVoucherDeliveryQuantity\(payload.quantity,line\?\.quantity_exact,line\?\.delivered_exact\)/);
 assert.match(page,/Entrega física registrada\. Revisa el saldo pendiente/);
 assert.doesNotMatch(page,/setMessage\(action==='deliver'&&payload.unreconciledStockConfirmed/);
});
