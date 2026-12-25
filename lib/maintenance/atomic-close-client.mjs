// Store only an opaque request id, order id and closure cycle. No names or notes.
export const ATOMIC_CLOSE_PENDING_KEY='motil:atomic-close:pending:v1';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function scopedAtomicCloseStorage(storage,scope){
  if(typeof scope!=='string'||scope.split(':').length!==2||!scope.split(':').every(part=>UUID.test(part)))throw new Error('No se pudo confirmar la identidad para recuperar el cierre.');
  const prefix=scope.toLowerCase()+':';
  return {getItem:key=>storage.getItem(prefix+key),setItem:(key,value)=>storage.setItem(prefix+key,value),removeItem:key=>storage.removeItem(prefix+key)};
}
function valid(value){
  return !!value && UUID.test(value.orderId??'') && UUID.test(value.requestId??'') &&
    Number.isSafeInteger(value.previousClosureSequence) && value.previousClosureSequence>=0;
}
export function readPendingClose(storage) {
  const raw=storage.getItem(ATOMIC_CLOSE_PENDING_KEY);
  if (!raw) return null;
  let value;
  try{value=JSON.parse(raw);}catch{throw new Error('No se pudo leer la solicitud de cierre pendiente.');}
  if(!valid(value)) throw new Error('La solicitud de cierre pendiente no es válida.');
  return {orderId:value.orderId,requestId:value.requestId,previousClosureSequence:value.previousClosureSequence};
}
export function preparePendingClose(storage,orderId,previousClosureSequence,randomUUID) {
  const current=readPendingClose(storage);
  if(current) {
    if(current.orderId!==orderId)throw new Error('Primero comprueba el resultado del cierre anterior.');
    return current;
  }
  const value={orderId,requestId:randomUUID(),previousClosureSequence};
  if(!valid(value))throw new Error('No se pudo comprobar el ciclo de cierre. Actualiza la OT.');
  // A durable token must be stored before any mutation. If storage is blocked, stop.
  storage.setItem(ATOMIC_CLOSE_PENDING_KEY,JSON.stringify(value));
  if(readPendingClose(storage)?.requestId!==value.requestId)throw new Error('No se pudo guardar la solicitud de cierre.');
  return value;
}
export function clearPendingClose(storage,expected) {
  const current=readPendingClose(storage);
  if(current?.requestId===expected.requestId&&current.orderId===expected.orderId)
    storage.removeItem(ATOMIC_CLOSE_PENDING_KEY);
}
export async function sendPendingClose(fetcher,pending) {
  let response,payload;
  try {
    response=await fetcher('/api/maintenance/work-orders/'+encodeURIComponent(pending.orderId)+'/close',{
      method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({request_id:pending.requestId,expected_previous_closure_sequence:pending.previousClosureSequence}),
    });
    payload=await response.json();
  }catch{
    return {kind:'uncertain',message:'No se pudo confirmar el cierre. Reintenta con la misma solicitud.'};
  }
  const receipt=payload?.receipt;
  if(response.ok && receipt?.order_id===pending.orderId && receipt?.request_id===pending.requestId &&
      typeof receipt.idempotent==='boolean' && /^\d+$/.test(String(receipt.event_id)))
    return {kind:'confirmed',receipt};
  if(!response.ok && response.status>=400 && response.status<500 && payload?.retryable===false)
    return {kind:'rejected',message:payload.error||'La OT no se pudo cerrar. Actualiza y revisa su estado.'};
  return {kind:'uncertain',message:payload?.error||'No se pudo confirmar el cierre. Reintenta con la misma solicitud.'};
}
