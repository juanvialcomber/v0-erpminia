'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, PackageCheck } from 'lucide-react';
import { isCanonicalPurchaseId, type ReceiptEvidenceState } from '@/lib/procurement/order-receipt-evidence.mjs';

type ReceiptEvidence = { readOnly:true; state:ReceiptEvidenceState; orderNumber:string|null; lastReceivedAt:string|null; receipts:{id:string;receipt_number:string|null;received_at:string|null;status:string|null}[]; receiptTotal:number };
const labels:Record<ReceiptEvidenceState,{status:string;action:string}> = {
  not_verified:{status:'Recepción MOTIL no verificada',action:'Compras debe confirmar el vínculo con una orden operativa antes de pedir la recepción a Bodega.'},
  not_linked:{status:'Sin recepción vinculada',action:'Bodega debe verificar si existe un comprobante de recepción para esta orden.'},
  partial:{status:'Recepción parcial registrada',action:'Bodega debe revisar las cantidades pendientes de esta orden.'},
  recorded_unconfirmed:{status:'Recepción registrada, cobertura por verificar',action:'Bodega debe contrastar las partidas con el comprobante.'},
  recorded_no_pending:{status:'Recepción registrada, sin cantidades pendientes en la OC',action:'Finanzas debe contrastar la factura con el respaldo. Esto no concilia ni autoriza el pago.'},
};
const receiptDate=(value:string|null)=>value&&Number.isFinite(Date.parse(value))
  ?new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeZone:'America/Santiago'}).format(new Date(value)):null;
async function readReceipt(url:string):Promise<ReceiptEvidence>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  const body=await response.json().catch(()=>null);
  if(!response.ok||body?.readOnly!==true||!Object.hasOwn(labels,body?.state)||!Array.isArray(body.receipts))throw new Error('Recepción no disponible');
  return body;
}
export function OrderReceiptEvidence({orderId, showPurchaseLink=false}:{orderId:string|null;showPurchaseLink?:boolean}){
  const canonical=isCanonicalPurchaseId(orderId)?orderId:null;
  const {data,error,isLoading,mutate}=useSWR(canonical?'/api/procurement/order-receipt-evidence?orden='+encodeURIComponent(canonical):null,readReceipt,{shouldRetryOnError:false,revalidateOnFocus:false});
  const verified=!error&&!isLoading?data:undefined;
  const current=labels[data?.state??'not_verified'];
  return <section id="respaldo-recepcion" aria-label="Respaldo de recepción" className="scroll-mt-20 space-y-2 rounded-lg bg-muted/50 p-4 text-sm">
    <h3 className="flex flex-wrap items-center gap-2 font-medium"><PackageCheck className="size-4" aria-hidden="true"/> Recepción de Bodega{verified?.orderNumber?' · OC '+verified.orderNumber:''}</h3>
    {isLoading?<p role="status">Consultando el respaldo de MOTIL…</p>:error?<><p role="alert">No fue posible verificar la recepción. No significa que no exista.</p>{canonical?<button type="button" className="underline" onClick={()=>void mutate().catch(()=>{})}>Reintentar recepción</button>:null}</>:<>
      <p className="font-semibold">{current.status}</p>
      <p className="text-muted-foreground">{current.action}</p>
      {data?.receipts.length?<details className="rounded-md bg-card p-3">
        <summary className="cursor-pointer font-medium focus-visible:ring-2 focus-visible:ring-primary">Comprobantes de recepción ({data.receiptTotal})</summary>
        <ul className="mt-2 space-y-1 text-xs">
          {data.receipts.map(receipt=><li key={receipt.id}>{receipt.receipt_number||'Comprobante sin folio'} · {receiptDate(receipt.received_at)||'Fecha no disponible'}</li>)}
        </ul>
        {data.receiptTotal>data.receipts.length?<p className="mt-2 text-xs text-muted-foreground">Se muestran los últimos {data.receipts.length} registros.</p>:null}
      </details>:null}
    </>}
    <p className="text-xs text-muted-foreground">La guía Laudus no sustituye el comprobante de recepción.</p>
    {showPurchaseLink&&canonical&&verified&&verified.state!=='not_verified'?<Link className="inline-flex min-h-10 items-center gap-2 rounded-md bg-card px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-primary" href={'/dashboard/compras/flujo?orden='+encodeURIComponent(canonical)+'#respaldo-recepcion'}>Abrir respaldo en Compras <ArrowRight className="size-4" aria-hidden="true"/></Link>:null}
  </section>;
}
export function LinkedPurchaseReceipt(){
  const [order,setOrder]=useState<string|null>(null);
  useEffect(()=>{
    const value=new URLSearchParams(window.location.search).get('orden');
    if(isCanonicalPurchaseId(value))setOrder(value);
  },[]);
  return order?<OrderReceiptEvidence orderId={order}/>:null;
}
