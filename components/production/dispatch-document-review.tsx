'use client';

import {useRef,useState} from 'react';
import type {ChangeEvent} from 'react';
import {parseDispatchReview} from '@/lib/production/dispatch-document-review.mjs';
import type {DispatchReview} from '@/lib/production/dispatch-document-review.mjs';

const tonnes = new Intl.NumberFormat('es-CL',{minimumFractionDigits:2,maximumFractionDigits:3});
const endpoint = '/api/produccion/despachos/cotejos';
const labelDate = (value:string) => value.split('-').reverse().join('/');
const kilograms = new Intl.NumberFormat('es-CL',{signDisplay:'exceptZero'});

export function DispatchDocumentReview(){
  const [review,setReview]=useState<DispatchReview|null>(null);
  const [message,setMessage]=useState('');
  const [loading,setLoading]=useState(false);
  const [raw,setRaw]=useState('');
  const [stored,setStored]=useState<{id:string;createdAt:string}[]|null>(null);
  const [more,setMore]=useState(false);
  const [remoteBusy,setRemoteBusy]=useState(false);
  const [remoteStatus,setRemoteStatus]=useState('');
  const [canSave,setCanSave]=useState(false);
  const current=useRef(0);
  async function list(){
    const response=await fetch(endpoint,{cache:'no-store'});
    if(!response.ok)throw new Error(response.status===403?'La consulta de cotejos guardados requiere acceso de administración.':'No se pudo consultar los cotejos guardados.');
    const result=await response.json();
    setStored(result.documents);
    setMore(result.more===true);
    setCanSave(result.canSave===true);
  }
  async function storedAction(action:'list'|'save'|'open', id?:string){
    setRemoteBusy(true);
    setRemoteStatus('');
    try{
      if(action==='list'){await list();return;}
      if(action==='save'){
        if(!raw||!review)return;
        const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:raw});
        const result=await response.json();
        if(!response.ok)throw new Error(result.error||'No se pudo guardar el cotejo.');
        setRemoteStatus(result.existing?'El cotejo ya estaba guardado.':'Cotejo guardado como respaldo documental.');
        await list().catch(()=>setStored(null));
        return;
      }
      const response=await fetch(endpoint+'?id='+encodeURIComponent(id??''),{cache:'no-store'});
      if(!response.ok)throw new Error('No se pudo abrir el cotejo guardado.');
      const result=await response.json();
      setReview(parseDispatchReview(result.document));
      setRaw('');
    }catch(error){setRemoteStatus(error instanceof Error?error.message:'No se pudo completar la operación.');}
    finally{setRemoteBusy(false);}
  }
  async function openFile(event:ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file)return;
    const run=++current.current;
    setLoading(true);
    setReview(null);
    setRaw('');
    setMessage('');
    try{
      if(file.size>131072)throw new Error('El archivo supera 128 KB.');
      const document=await file.text();
      const data=parseDispatchReview(document);
      if(run===current.current){setReview(data);setRaw(document);}
    }catch(error){
      if(run===current.current)setMessage(error instanceof SyntaxError
        ? 'El archivo no es un cotejo JSON válido.'
        : error instanceof Error ? error.message : 'No se pudo leer el cotejo.');
    }finally{
      if(run===current.current)setLoading(false);
    }
  }
  return <section className="space-y-3 rounded-lg border bg-card p-4" aria-labelledby="document-review-title">
    <div>
      <h2 id="document-review-title" className="font-semibold">Cotejo de pesos por lote</h2>
      <p className="text-sm text-muted-foreground">Compara pesos húmedos de origen y destino según una planilla. No acredita guía, patente, ticket de pesaje ni entrega.</p>
    </div>
    <div>
      <label htmlFor="dispatch-review-file" className="block text-sm font-medium">Abrir archivo de cotejo</label>
      <input id="dispatch-review-file" type="file" accept=".json,application/json" onChange={openFile} disabled={remoteBusy}
        className="mt-1 w-full max-w-sm rounded-md border px-2 py-2 text-sm" />
      <p className="mt-1 text-xs text-muted-foreground">Abrir el archivo solo lo lee en tu navegador. Guardarlo deja un respaldo separado del historial oficial.</p>
    </div>
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={remoteBusy||loading} onClick={()=>void storedAction('list')} className="min-h-11 rounded-md border px-3 text-sm disabled:opacity-50">Ver cotejos guardados</button>
        {canSave&&raw&&review ? <button type="button" disabled={remoteBusy||loading} onClick={()=>void storedAction('save')} className="min-h-11 rounded-md border border-primary px-3 text-sm disabled:opacity-50">Guardar como respaldo</button> : null}
      </div>
      {remoteBusy ? <p role="status" className="text-sm">Procesando cotejo…</p> : null}
      {remoteStatus ? <p role="status" className="text-sm">{remoteStatus}</p> : null}
      {stored?.length===0 ? <p className="text-sm text-muted-foreground">Todavía no hay cotejos guardados.</p> : null}
      {stored?.length ? <ul className="space-y-1">{stored.map(record=><li key={record.id}><button type="button" disabled={remoteBusy||loading} onClick={()=>void storedAction('open',record.id)} className="min-h-11 text-sm underline underline-offset-2">
        Abrir respaldo · {record.createdAt ? new Date(record.createdAt).toLocaleString('es-CL',{timeZone:'America/Santiago'}) : 'Sin fecha'}
      </button></li>)}</ul> : null}
      {more ? <p className="text-xs text-muted-foreground">Se muestran solo los últimos 20 respaldos.</p> : null}
    </div>
    {loading ? <p role="status" className="text-sm">Leyendo cotejo…</p> : null}
    {message ? <p role="alert" className="text-sm text-destructive">{message}</p> : null}
    {review ? <>
      <p role="status" className="text-sm"><strong>{review.rows.length} lotes</strong> · período según filas: {labelDate(review.rows[0].date)} al {labelDate(review.rows[review.rows.length-1].date)} · {review.receiver}.<br/>Archivo original: {review.sourceFile}, hoja {review.sourceSheet}</p>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Pesos por lote">
        <table className="w-full min-w-max text-left text-sm">
          <thead className="border-b"><tr>
            <th scope="col" className="p-2">Fecha</th><th scope="col" className="p-2">Lote</th>
            <th scope="col" className="p-2 text-right">Origen (t húmedas)</th>
            <th scope="col" className="p-2 text-right">Destino (t húmedas)</th>
            <th scope="col" className="p-2 text-right">Destino − origen (kg)</th><th scope="col" className="p-2 text-right">Fila de origen</th>
          </tr></thead>
          <tbody>{review.rows.map(row=><tr key={row.sourceRow} className="border-b">
            <td className="p-2">{row.date.split('-').reverse().join('/')}</td><td className="p-2 font-medium">{row.lot}</td>
            <td className="p-2 text-right tabular-nums">{tonnes.format(row.originWetKg/1000)}</td>
            <td className="p-2 text-right tabular-nums">{tonnes.format(row.destinationWetKg/1000)}</td>
            <td className="p-2 text-right tabular-nums">{kilograms.format(row.differenceKg)}</td>
            <td className="p-2 text-right tabular-nums">{row.sourceRow}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </> : null}
  </section>;
}
