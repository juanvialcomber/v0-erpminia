'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { formatLaudusAppliedAmount, type sourceInvoicePaymentPreview } from '@/lib/finance/laudus-invoice-payments.mjs';

type Result=ReturnType<typeof sourceInvoicePaymentPreview>&{invoiceId:string;readOnly:true;bankReconciliationVerified:false};
async function read(url:string):Promise<Result>{
  const response=await fetch(url,{cache:'no-store',credentials:'include'});
  const body=await response.json().catch(()=>null);
  if(!response.ok||body?.readOnly!==true||body.bankReconciliationVerified!==false||!Array.isArray(body.rows)){
    throw new Error(body?.error||'No se pudieron cargar las aplicaciones de pago.');
  }
  return body;
}
export function LaudusInvoicePayments({invoiceId}:{invoiceId:string}){
  const [opened,setOpened]=useState(false);
  const {data,error,isLoading,mutate}=useSWR<Result>(opened?'/api/finance/laudus-invoice-payments?invoiceId='+encodeURIComponent(invoiceId):null,
    read,{shouldRetryOnError:false,revalidateOnFocus:false});
  return <details className="rounded-lg bg-card p-3" onToggle={event=>{if(event.currentTarget.open)setOpened(true)}}>
    <summary className="cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary">Ver aplicaciones de pago en Laudus</summary>
    <p className="mt-2 text-xs leading-5 text-muted-foreground">Son aplicaciones de la factura completa, no pagos atribuibles a la OC. Una marca de depósito en Laudus no verifica la conciliación bancaria.</p>
    {isLoading?<p className="mt-2 text-xs" role="status">Consultando aplicaciones en Laudus…</p>:null}
    {error?<div role="alert" className="mt-2 space-y-1 text-xs"><p>{error.message}</p><Button type="button" variant="ghost" className="min-h-10" onClick={()=>void mutate()}>Reintentar</Button></div>:null}
    {!error&&data?.invoiceId===invoiceId?<div className="mt-2 space-y-2">
      <p role="status" className="text-xs font-medium">{data.total===0?'No hay aplicaciones sincronizadas para esta factura.':data.truncated?`Vista parcial: ${data.rows.length} de ${data.total} aplicaciones.`:`${data.total} ${data.total===1?'aplicación informada':'aplicaciones informadas'} por Laudus.`}</p>
      {data.rows.length?<ul className="space-y-1" aria-label="Aplicaciones de origen">{data.rows.map((row,index)=>
        <li key={index} className="flex flex-wrap items-start justify-between gap-2 rounded-md bg-muted/45 p-3">
          <div>
            <p className="font-medium">{row.paymentId?'Pago ID Laudus '+row.paymentId:'Pago sin ID de origen verificado'}</p>
            <p className="text-xs text-muted-foreground">{row.headerVerified
              ? `${row.sourceDate??'Fecha de origen no informada'} · ${row.depositFlag===true?'Depósito informado por Laudus':row.depositFlag===false?'Sin marca de depósito en Laudus':'Marca de depósito no informada'}`
              : 'Cabecera de pago no verificada.'}</p>
          </div>
          <p className="text-xs font-medium tabular-nums">{row.amountState==='currency_unverified'?'Moneda de aplicación no comparable':formatLaudusAppliedAmount(row.applied,row.currency)}</p>
        </li>)}</ul>:null}
    </div>:null}
  </details>;
}
