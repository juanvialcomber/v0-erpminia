'use client';

import {useRef,useState} from 'react';
import type {ChangeEvent} from 'react';
import {parseDispatchReview} from '@/lib/production/dispatch-document-review.mjs';
import type {DispatchReview} from '@/lib/production/dispatch-document-review.mjs';

const tonnes = new Intl.NumberFormat('es-CL',{minimumFractionDigits:2,maximumFractionDigits:3});
const kilograms = new Intl.NumberFormat('es-CL',{signDisplay:'exceptZero'});

export function DispatchDocumentReview(){
  const [review,setReview]=useState<DispatchReview|null>(null);
  const [message,setMessage]=useState('');
  const [loading,setLoading]=useState(false);
  const current=useRef(0);
  async function openFile(event:ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file)return;
    const run=++current.current;
    setLoading(true);
    setReview(null);
    setMessage('');
    try{
      if(file.size>131072)throw new Error('El archivo supera 128 KB.');
      const data=parseDispatchReview(await file.text());
      if(run===current.current)setReview(data);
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
      <input id="dispatch-review-file" type="file" accept=".json,application/json" onChange={openFile}
        className="mt-1 w-full max-w-sm rounded-md border px-2 py-2 text-sm" />
      <p className="mt-1 text-xs text-muted-foreground">El archivo se lee en este navegador. No se envía a MOTIL ni cambia el historial.</p>
    </div>
    {loading ? <p role="status" className="text-sm">Leyendo cotejo…</p> : null}
    {message ? <p role="alert" className="text-sm text-destructive">{message}</p> : null}
    {review ? <>
      <p role="status" className="text-sm"><strong>{review.rows.length} lotes</strong> · {review.receiver} · {review.sourceFile}, hoja {review.sourceSheet}</p>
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
