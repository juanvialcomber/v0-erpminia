// Durable isolated-preview receipt intent. One unresolved intent per actor/org,
// shared by both receipt entry surfaces, never regenerated after timeout.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function receiptIntentKey(scope){
 if(typeof scope!=='string'||scope.split(':').length!==2||!scope.split(':').every(x=>UUID.test(x)))throw Error('No se pudo confirmar la identidad de esta recepción.');
 return 'motil:purchase-receipt-preview:v2:'+scope.toLowerCase();
}
function validPayload(p){
 return p&&typeof p==='object'&&UUID.test(p.purchaseOrderId)&&typeof p.warehouseCode==='string'&&p.warehouseCode.trim()!==''&&Array.isArray(p.lines)&&p.lines.length>0;
}
export function readReceiptIntent(storage,scope){
 const raw=storage.getItem(receiptIntentKey(scope));
 if(raw===null)return null;
 let intent;try{intent=JSON.parse(raw);}catch{throw Error('Hay una solicitud de recepción local que no se pudo recuperar. No se enviará otra.');}
 if(intent?.version!==2||!validPayload(intent.payload)||!UUID.test(intent.payload.requestId)||intent.payload.action!=='receive_purchase_order')
  throw Error('Hay una solicitud de recepción local que no se pudo recuperar. No se enviará otra.');
 return intent;
}
export function createReceiptIntent(storage,scope,payload,label,newId=()=>crypto.randomUUID()){
 if(readReceiptIntent(storage,scope))throw Error('Primero confirma la recepción que sigue pendiente.');
 if(!validPayload(payload))throw Error('Selecciona una OC, una bodega y cantidades recibidas.');
 const requestId=newId();if(!UUID.test(requestId))throw Error('No se pudo generar el identificador de recepción.');
 const intent={version:2,attempted:false,attemptCount:0,orderLabel:String(label||payload.purchaseOrderId),payload:{...payload,action:'receive_purchase_order',requestId}};
 // Clone through JSON; storage contains exactly the payload that will be retried.
 storage.setItem(receiptIntentKey(scope),JSON.stringify(intent));
 const persisted=readReceiptIntent(storage,scope);
 if(persisted?.payload.requestId!==requestId)throw Error('No se pudo guardar de forma segura la solicitud de recepción.');
 return persisted;
}
export function markReceiptAttempt(storage,scope,requestId){
 const current=readReceiptIntent(storage,scope);
 if(current?.payload.requestId!==requestId)throw Error('Cambió la solicitud local de recepción; no se enviará otra.');
 // Missing legacy metadata is conservatively treated as already attempted.
 const wasUncertain=current.attempted!==false;
 const marked={...current,attempted:true,attemptCount:(Number.isSafeInteger(current.attemptCount)?current.attemptCount:0)+1,lastAttemptAt:new Date().toISOString()};
 storage.setItem(receiptIntentKey(scope),JSON.stringify(marked));
 const persisted=readReceiptIntent(storage,scope);
 if(persisted?.payload.requestId!==requestId||persisted.attempted!==true)throw Error('No se pudo registrar el estado de la solicitud antes de enviarla.');
 return {intent:persisted,wasUncertain};
}
export function clearReceiptIntent(storage,scope,requestId){
 const current=readReceiptIntent(storage,scope);
 if(current?.payload.requestId!==requestId)throw Error('Cambió la solicitud local de recepción; actualiza antes de seguir.');
 storage.removeItem(receiptIntentKey(scope));
}
// Only known transactional/no-write domain errors may clear a first attempt.
// A retry denial cannot prove the previous HTTP attempt did not commit.
const firstAttemptNoWriteCodes=new Set([
 'RECEIPT_INPUT_INVALID','RECEIPT_ACTOR_DENIED','RECEIPT_ACTOR_IDENTITY_AMBIGUOUS',
 'RECEIPT_LINKAGE_INVALID','RECEIPT_LINKAGE_CHANGED','RECEIPT_WAREHOUSE_INVALID',
 'RECEIPT_ORDER_NOT_OPEN','RECEIPT_LINE_INVALID','RECEIPT_QUANTITY_INVALID',
 'RECEIPT_EXCEEDS_ORDERED','RECEIPT_PRODUCT_INVALID','RECEIPT_COST_UNVERIFIED',
 'RECEIPT_STOCK_IDENTITY_AMBIGUOUS','RECEIPT_LEGACY_BATCH_CONFLICT'
]);
export function receiptOutcome(status,body,resultField,wasUncertain=false){
 if(status>=200&&status<300&&typeof body?.[resultField]==='string'&&UUID.test(body[resultField]))return 'success';
 if(!wasUncertain&&[400,403,409].includes(status)&&body?.retryable===false&&firstAttemptNoWriteCodes.has(body.code))return 'known_error';
 return 'unknown';
}
