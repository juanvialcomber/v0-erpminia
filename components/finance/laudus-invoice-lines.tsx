'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type {LaudusServiceHint} from '@/lib/finance/laudus-service-evidence.mjs';
import { Button } from '@/components/ui/button';
import { formatLaudusLineQuantity, type sourceInvoiceLinePreview } from '@/lib/finance/laudus-invoice-lines.mjs';

type Result=ReturnType<typeof sourceInvoiceLinePreview>&{invoiceId:string;sourceWarehouse:string|null;serviceEvidence?:LaudusServiceHint|null;readOnly:true};
async function read(url:string):Promise<Result> {
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  const body=await response.json().catch(()=>null);
  if(!response.ok||body?.readOnly!==true||!Array.isArray(body.rows))throw new Error(body?.error||'No se pudo cargar el detalle de partidas.');
  return body;
}

export function useLaudusInvoiceLines(invoiceId:string|null) {
  return useSWR<Result>(
    invoiceId?'/api/finance/laudus-invoice-lines?invoiceId='+encodeURIComponent(invoiceId):null,
    read,{revalidateOnFocus:false,shouldRetryOnError:false},
  );
}

export function LaudusInvoiceLines({invoiceId}:{invoiceId:string}){
  const [opened,setOpened]=useState(false);
  const {data,error,isLoading,mutate}=useLaudusInvoiceLines(opened?invoiceId:null);
  return <details className="rounded-lg bg-card p-3" onToggle={event=>{if(event.currentTarget.open)setOpened(true)}}>
    <summary className="cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary">Ver partidas de la factura</summary>
    {isLoading?<p className="mt-3 text-xs text-muted-foreground" role="status">Consultando partidas en Laudus…</p>:null}
    {error?<div role="alert" className="mt-3 space-y-2 text-xs"><p>{error.message}</p><Button type="button" variant="ghost" className="min-h-10" onClick={()=>void mutate()}>Reintentar</Button></div>:null}
    {!error&&data?.invoiceId===invoiceId?<div className="mt-3 space-y-2">
      {data.sourceWarehouse?<p className="text-xs"><strong>Bodega informada por Laudus:</strong> {data.sourceWarehouse}</p>:null}
      <p className="text-xs leading-5 text-muted-foreground">Son partidas de la factura completa. No acreditan recepción, conformidad del servicio ni que cada partida corresponda a esta OC.</p>
      <p role="status" className="text-xs font-medium">
        {data.total===0?'No hay partidas sincronizadas para esta factura.':data.truncated?`Vista parcial: ${data.rows.length} de ${data.total} partidas.`:`${data.total} partidas sincronizadas.`}
      </p>
      {data.rows.length?<ol className="space-y-1" aria-label="Partidas de origen">
        {data.rows.map((row,index)=><li key={index} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-md bg-muted/45 px-3 py-2">
          <span className="min-w-0 break-words text-sm">{row.description??'Sin descripción de origen'}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{formatLaudusLineQuantity(row.quantity,row.unit)}</span>
        </li>)}
      </ol>:null}
    </div>:null}
  </details>;
}
