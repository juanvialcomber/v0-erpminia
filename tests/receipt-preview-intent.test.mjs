import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {receiptIntentKey,readReceiptIntent,createReceiptIntent,markReceiptAttempt,clearReceiptIntent,receiptOutcome} from '../lib/procurement/receipt-preview-intent.mjs';
const scope='00000000-0000-0000-0000-000000000001:00000000-0000-0000-0000-000000000002',order='00000000-0000-0000-0000-000000000003',uuid='00000000-0000-0000-0000-000000000004',rec='00000000-0000-0000-0000-000000000005';
const payload={purchaseOrderId:order,warehouseCode:'002',lines:[{purchase_order_line_id:1,quantity_received:'0.000001',quantity_accepted:'0.000001',quantity_rejected:0,batch_number:'A',expiry_date:'2027-01-01'}]};
const makeStorage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
test('new intent persists exact payload before mutation; reload and both surfaces recover same UUID',()=>{
 const storage=makeStorage();assert.equal(readReceiptIntent(storage,scope),null);
 const intent=createReceiptIntent(storage,scope,payload,'OC fixture',()=>uuid);
 assert.equal(intent.payload.requestId,uuid);assert.deepEqual(readReceiptIntent(storage,scope),intent);
 assert.deepEqual(intent.payload.lines,payload.lines);assert.equal(intent.payload.warehouseCode,'002');
 assert.throws(()=>createReceiptIntent(storage,scope,{...payload,warehouseCode:'003'},'changed',()=>rec),/pendiente/);
 assert.deepEqual(readReceiptIntent(storage,scope),intent);
});
test('unknown response never qualifies for clear, only proven success or explicit known error',()=>{
 const storage=makeStorage();createReceiptIntent(storage,scope,payload,'OC fixture',()=>uuid);
 for(const [status,body] of [[503,{retryable:true}],[500,{}],[401,{}],[200,{receiptId:'not-a-uuid'}],[409,{error:'generic'}]]){
  assert.equal(receiptOutcome(status,body,'receiptId'),'unknown');assert.equal(readReceiptIntent(storage,scope).payload.requestId,uuid);
 }
 assert.equal(receiptOutcome(409,{code:'RECEIPT_EXCEEDS_ORDERED',retryable:false},'receiptId',false),'known_error');
 assert.equal(receiptOutcome(409,{code:'RECEIPT_REQUEST_CONFLICT',retryable:false},'receiptId',false),'unknown');
 assert.equal(receiptOutcome(200,{receiptId:rec},'receiptId'),'success');
 assert.equal(receiptOutcome(201,{id:rec},'id'),'success');
 assert.throws(()=>clearReceiptIntent(storage,scope,rec),/Cambió/);
 clearReceiptIntent(storage,scope,uuid);assert.equal(readReceiptIntent(storage,scope),null);
});
test('attempt metadata survives reload; later authorization or domain denial cannot clear uncertain intent',()=>{
 const storage=makeStorage();createReceiptIntent(storage,scope,payload,'OC fixture',()=>uuid);
 let attempt=markReceiptAttempt(storage,scope,uuid);assert.equal(attempt.wasUncertain,false);assert.equal(attempt.intent.attempted,true);
 assert.equal(readReceiptIntent(storage,scope).attemptCount,1);
 // Another tab sees the same attempt and cannot replace it.
 assert.throws(()=>createReceiptIntent(storage,scope,payload,'OC fixture',()=>rec),/pendiente/);
 attempt=markReceiptAttempt(storage,scope,uuid);assert.equal(attempt.wasUncertain,true);assert.equal(attempt.intent.attemptCount,2);
 for(const code of ['RECEIPT_ACTOR_DENIED','RECEIPT_ORDER_NOT_OPEN','RECEIPT_REQUEST_CONFLICT']){
  assert.equal(receiptOutcome(409,{code,retryable:false},'receiptId',attempt.wasUncertain),'unknown');
  assert.equal(receiptOutcome(403,{code,retryable:false},'receiptId',attempt.wasUncertain),'unknown');
 }
 assert.equal(readReceiptIntent(storage,scope).payload.requestId,uuid);
 assert.equal(receiptOutcome(200,{receiptId:rec},'receiptId',attempt.wasUncertain),'success');
});
test('missing warehouse, corrupted storage and mismatched actor scopes fail safely',()=>{
 const storage=makeStorage();
 assert.throws(()=>createReceiptIntent(storage,scope,{...payload,warehouseCode:''},'',()=>uuid),/bodega/);
 assert.throws(()=>receiptIntentKey('not-an-actor-scope'),/identidad/);
 storage.setItem(receiptIntentKey(scope),'{bad');
 assert.throws(()=>readReceiptIntent(storage,scope),/recuperar/);
 assert.equal(readReceiptIntent(storage,'00000000-0000-0000-0000-000000000001:00000000-0000-0000-0000-000000000009'),null);
});
test('both preview forms require explicit warehouse and offer durable recovery without new UUID from UI',()=>{
 const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 for(const name of ['procurement-receipt-inbox','progressive-procurement-workflow']){
  const s=src('components/procurement/'+name+'.tsx');
  assert.match(s,/receiptPreview===true/);assert.match(s,/useReceiptPreviewIntent\(previewEnabled,data\?\.receiptActorScope\)/);
  assert.match(s,/ReceiptPreviewWarehouse/);assert.match(s,/ReceiptPreviewBatch/);assert.match(s,/ReceiptPreviewRecovery/);
  assert.match(s,/preview\.submit\(/);assert.match(s,/preview\.retry\(/);assert.match(s,/preview\.blocked/);
  assert.doesNotMatch(s,/crypto\.randomUUID/);
 }
 const hook=src('lib/procurement/use-receipt-preview-intent.ts');
 assert.match(hook,/navigator\.locks\.request/);assert.match(hook,/JSON\.stringify\(marked\.intent\.payload\)/);
 assert.match(hook,/outcome==='success'\|\|outcome==='known_error'/);
 assert.match(hook,/clearReceiptIntent/);assert.match(hook,/window\.localStorage/);
});
