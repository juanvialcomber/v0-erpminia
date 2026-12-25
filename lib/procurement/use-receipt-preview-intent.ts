'use client';
import { useEffect, useState } from 'react';
import { receiptIntentKey, readReceiptIntent, createReceiptIntent, markReceiptAttempt, clearReceiptIntent, receiptOutcome } from '@/lib/procurement/receipt-preview-intent.mjs';

export function useReceiptPreviewIntent(enabled:boolean,scope?:string){
  const [intent,setIntent]=useState<any>(null);
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [storageError,setStorageError]=useState<string|null>(null);
  useEffect(()=>{
    setReady(false);setIntent(null);setStorageError(null);
    if(!enabled||!scope)return;
    const refresh=()=>{
      try{setIntent(readReceiptIntent(window.localStorage,scope));setStorageError(null);setReady(true);}
      catch(error){setStorageError(error instanceof Error?error.message:'No se pudo recuperar la recepción pendiente.');setReady(false);}
    };
    refresh();
    const listener=(event:StorageEvent)=>{if(event.key===receiptIntentKey(scope))refresh();};
    window.addEventListener('storage',listener);
    return()=>window.removeEventListener('storage',listener);
  },[enabled,scope]);

  async function run(endpoint:string,resultField:string,payload?:Record<string,unknown>,label?:string){
    if(!enabled||!scope||!ready||busy)return {ok:false,message:'Espera a que se confirme la solicitud de recepción.'};
    if(!navigator.locks?.request)return {ok:false,message:'Este navegador no permite asegurar una recepción entre pestañas. Usa un navegador compatible.'};
    setBusy(true);
    try{
      return await navigator.locks.request(receiptIntentKey(scope),async()=>{
        const storage=window.localStorage;
        const current=readReceiptIntent(storage,scope);
        if(payload&&current){setIntent(current);return {ok:false,message:'Primero confirma la recepción pendiente; no se enviará otra.'};}
        const saved=payload?createReceiptIntent(storage,scope,payload,label):current;
        if(!saved)return {ok:false,message:'No existe una recepción pendiente para confirmar.'};
        const marked=markReceiptAttempt(storage,scope,saved.payload.requestId);
        setIntent(marked.intent);
        // Persist attempt/uncertainty metadata before the request. Timeout/fetch/JSON failure retains the
        // exact payload and UUID. No edit/reset is offered in the unknown state.
        const controller=new AbortController();
        const timeout=window.setTimeout(()=>controller.abort(),30000);
        try{
          const response=await fetch(endpoint,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(marked.intent.payload),signal:controller.signal});
          const body=await response.json().catch(()=>null);
          const outcome=receiptOutcome(response.status,body,resultField,marked.wasUncertain);
          if(outcome==='success'||outcome==='known_error'){
            clearReceiptIntent(storage,scope,saved.payload.requestId);setIntent(null);
            if(outcome==='success')return {ok:true,message:'Recepción registrada correctamente.'};
            return {ok:false,message:body?.error||'La recepción fue rechazada. Corrige los datos antes de enviar otra.'};
          }
          return {ok:false,message:marked.wasUncertain ? 'No se pudo demostrar si la recepción anterior se registró. Conserva la solicitud y compruébala nuevamente o pide conciliación con su identificador.' : body?.error||'No se pudo confirmar la recepción. Comprueba la misma solicitud sin cambiar sus datos.'};
        }catch{
          return {ok:false,message:'No se pudo confirmar la recepción. Comprueba la misma solicitud sin cambiar sus datos.'};
        }finally{window.clearTimeout(timeout);}
      });
    }catch(error){
      return {ok:false,message:error instanceof Error?error.message:'No se pudo guardar la solicitud de recepción de forma segura.'};
    }finally{setBusy(false);}
  }
  return {intent,ready,busy,storageError,blocked:enabled&&(!ready||Boolean(intent)||Boolean(storageError)||busy),submit:(endpoint:string,resultField:string,payload:Record<string,unknown>,label:string)=>run(endpoint,resultField,payload,label),retry:(endpoint:string,resultField:string)=>run(endpoint,resultField)};
}
