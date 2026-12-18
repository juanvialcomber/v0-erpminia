'use client';

import {useState} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {com02CaseHref} from '@/lib/procurement/com02-case-reference.mjs';
import {parsePilotOrderNumber,type Com02ReceiptReview as Detail} from '@/lib/procurement/com02-receipt-review.mjs';

type Result=Detail|{state:'not_found'|'ambiguous'};
async function readOrder(url:string):Promise<Result> {
  const response=await fetch(url,{cache:'no-store',credentials:'same-origin'});
  const body=await response.json().catch(()=>null);
  if (!response.ok || body?.readOnly!==true || !['not_found','ambiguous','review'].includes(body.state)
    || (body.state==='review'&&!Array.isArray(body.lines))) throw new Error('Detalle no disponible');
  return body;
}
function amount(value:string,unit:string|null) {
  return value.replace('.',',') + (unit?' '+unit:' · unidad sin informar');
}
function dateLabel(value:string|null) {
  return value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeZone:'America/Santiago'}).format(new Date(value))
    : 'Fecha no disponible';
}

export function Com02ReceiptReview({caseReference,cacheScope='standalone'}:{caseReference?:string|null;cacheScope?:string}={}) {
  const embedded=caseReference!==undefined;
  const [input,setInput]=useState('');
  const [localOrder,setOrder]=useState<string|null>(null);
  const order=embedded?caseReference:localOrder;
  const [invalid,setInvalid]=useState(false);
  const lookup=order?`/api/procurement/com02-receipt-review?oc=${encodeURIComponent(order)}`:null;
  const {data,error,isValidating,mutate}=useSWR(lookup?[lookup,cacheScope] as const:null,([url])=>readOrder(url),{shouldRetryOnError:false,revalidateOnMount:true});
  const result=!isValidating&&!error?data:undefined;
  return <section id="revision-recepcion-com02" aria-labelledby="titulo-recepcion-com02" className="scroll-mt-20 space-y-4 rounded-xl bg-muted/45 p-4 sm:p-5">
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">COM-02 · Compras</p>
      <h2 id="titulo-recepcion-com02" className="mt-1 text-lg font-semibold">Revisar recepción por línea de OC</h2>
      <p className="mt-1 text-sm text-muted-foreground">Consulta una OC operativa de MOTIL. Las órdenes Laudus y de prueba no aparecen en esta consulta.</p>
    </div>
    {!embedded && <form className="space-y-2" onSubmit={event=>{
      event.preventDefault();
      const parsed=parsePilotOrderNumber(input);
      setInvalid(!parsed);
      if (parsed&&parsed===order) void mutate();
      else setOrder(parsed);
    }}>
      <Label htmlFor="com02-order">Número exacto de OC MOTIL</Label>
      <div className="flex flex-wrap gap-2">
        <Input id="com02-order" className="w-52 max-w-full" maxLength={50} value={input} aria-invalid={invalid}
          onChange={event=>{setInput(event.target.value);setOrder(null);setInvalid(false);}}/>
        <Button variant="outline" type="submit">Consultar OC</Button>
      </div>
      {invalid && <p role="alert" className="text-xs text-destructive">Ingresa un número de OC válido.</p>}
    </form>}
    <div aria-live="polite" className="space-y-3 text-sm">
      {embedded&&!order&&<p className="text-muted-foreground">Ingresa y consulta una OC para ver su recepción.</p>}
      {order&&isValidating&&<p>Consultando la OC…</p>}
      {order&&!isValidating&&error&&<p>No se pudo verificar el detalle. No significa que no exista recepción.</p>}
      {result?.state==='not_found'&&<p>No encontramos una OC operativa con ese número.</p>}
      {result?.state==='ambiguous'&&<p>Hay más de una OC operativa con ese número. No se seleccionó ninguna.</p>}
      {result?.state==='review'&&<>
        <p className="font-semibold">OC {result.orderNumber}</p>
        {result.lines.length? <ul className="space-y-2">{result.lines.map(line=><li key={line.id} className="space-y-2 rounded-lg bg-background/60 p-3 [overflow-wrap:anywhere]">
          <p className="font-medium">{[line.sku,line.description].filter(Boolean).join(' · ')||'Partida sin descripción'}</p>
          <p>Pedido: {amount(line.ordered,line.unit)}</p>
          {line.receipts.length? <ul className="space-y-2">{line.receipts.map(receipt=><li key={receipt.id} className="rounded-md bg-muted/45 p-2">
            <p className="font-medium">{receipt.number||'Recepción sin folio'} · {dateLabel(receipt.date)}</p>
            <dl className="mt-1 grid gap-1 sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Recibido</dt><dd>{amount(receipt.received,line.unit)}</dd></div>
              <div><dt className="text-muted-foreground">Aceptado</dt><dd>{amount(receipt.accepted,line.unit)}</dd></div>
              <div><dt className="text-muted-foreground">Rechazado</dt><dd>{amount(receipt.rejected,line.unit)}</dd></div>
            </dl>
          </li>)}</ul>:<p className="text-muted-foreground">Sin partidas de recepción vinculadas a esta línea.</p>}
        </li>)}</ul>:<p>No hay líneas de OC vinculadas.</p>}
      </>}
    </div>
    {!embedded && <Link className="inline-block text-sm font-medium underline underline-offset-4" href={com02CaseHref(null,result?.state==='review'?order:null)}>Revisar junto a un vale</Link>}
    <p className="text-xs text-muted-foreground">Solo consulta. Recepción y aceptación no acreditan retiro por vale ni asignación a una OT.</p>
  </section>;
}
