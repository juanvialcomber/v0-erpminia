'use client';

import {useRef,useState} from 'react';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {handoffConstanciaInput} from '@/lib/gerencia/os-handoff-constancia.mjs';
import type {HandoffKey} from '@/lib/gerencia/os-handoff-view.mjs';

type Result={available:boolean;canRecord:boolean;record:{recordedAt:string;reference?:string}|null};
async function read(url:string):Promise<Result> {
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
  const data=await response.json().catch(()=>null);
  if (!response.ok||typeof data?.available!=='boolean') throw new Error(data?.error??'Constancia no verificable.');
  return data;
}
const date=new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Santiago'});
export function useOsHandoffConstancia(caseKey:HandoffKey,scope:string) {
  const url='/api/gerencia/traspasos/constancias?caso='+caseKey;
  return useSWR([url,scope] as const,([path])=>read(path),{shouldRetryOnError:false,revalidateOnMount:true});
}

export function OsHandoffConstancia({caseKey,result}:{caseKey:HandoffKey;result:ReturnType<typeof useOsHandoffConstancia>}) {
  const {data,error,isValidating,mutate}=result;
  const request=useRef<{key:string;id:string}|null>(null);
  const [reference,setReference]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState('');
  const [failed,setFailed]=useState(false);

  async function save() {
    const text=reference.trim();
    if (saving) return;
    const identity=caseKey+':'+text;
    if (!request.current||request.current.key!==identity) request.current={key:identity,id:crypto.randomUUID()};
    const input=handoffConstanciaInput({caseKey,requestId:request.current.id,
      folio:caseKey==='com02'?text:null,reference:caseKey==='servicio'?text:null,confirmed});
    if (!input) {setFailed(true);setMessage('Revisa la referencia y confirma la comprobación.');return;}
    setSaving(true);setFailed(false);setMessage('');
    try {
      const response=await fetch('/api/gerencia/traspasos/constancias',{method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({...input,confirmed:true})});
      const result=await response.json().catch(()=>null);
      if (!response.ok||result?.saved!==true) throw new Error(result?.error??'No se pudo guardar la constancia.');
      setReference('');setConfirmed(false);request.current=null;
      setMessage('Constancia registrada. La revisión de la evidencia sigue pendiente.');
      void mutate();
    } catch(e) {
      setFailed(true);setMessage(e instanceof Error?e.message:'No pudimos guardar la constancia.');
    } finally {setSaving(false);}
  }

  return <section className="space-y-2 rounded-lg bg-muted/35 p-3" aria-labelledby="os-constancia-title">
    <h3 id="os-constancia-title" className="font-semibold">Constancia del primer paso</h3>
    <p className="text-xs text-muted-foreground">Deja constancia de una referencia. No certifica el documento, no aprueba el retiro ni autoriza un pago.</p>
    {isValidating?<p role="status" className="text-sm">Comprobando constancias…</p>:
      error?<div className="space-y-2"><p className="text-sm" role="alert">{error.message}</p><Button type="button" variant="outline" onClick={()=>void mutate()}>Reintentar constancia</Button></div>:
      data?.available===false?<p className="text-sm">El registro de constancias aún no está habilitado.</p>:
      data?.record?<p className="text-sm">Hay una referencia registrada{Number.isFinite(Date.parse(data.record.recordedAt))?' · '+date.format(new Date(data.record.recordedAt)):''}. Su validez sigue por revisar.</p>:
      data?.available?<p className="text-sm">Todavía no hay constancia de este paso.</p>:null}
    {!error&&!isValidating&&data?.canRecord&&data.record?.reference&&<p className="break-words text-xs text-muted-foreground">Referencia anotada: {data.record.reference}</p>}
    {!error&&!isValidating&&data?.available&&data.canRecord&&<form className="space-y-2" onSubmit={event=>{event.preventDefault();void save();}}>
      <label className="grid gap-1 text-sm">{caseKey==='com02'?'Folio del vale real':'Referencia del acta o avance visado'}
        <Input type="text" value={reference} maxLength={caseKey==='com02'?22:180} required disabled={saving} onChange={e=>setReference(e.target.value)}/>
      </label>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} required disabled={saving} onChange={e=>setConfirmed(e.target.checked)}/>
        {caseKey==='com02'?'Confirmo que corresponde a una OT real de este piloto.':'Confirmo que la referencia corresponde a los servicios de la factura 55 de RPR.'}
      </label>
      <Button type="submit" variant="outline" disabled={saving||!reference.trim()||!confirmed}>{saving?'Registrando…':'Registrar constancia'}</Button>
    </form>}
    {message&&<p role={failed?'alert':'status'} className="text-sm">{message}</p>}
  </section>;
}
