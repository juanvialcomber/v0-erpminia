'use client';

import {useState} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {com02PilotReview} from '@/lib/bodega/com02-pilot-review.mjs';
import {com02CaseHref} from '@/lib/procurement/com02-case-reference.mjs';
import {parseVoucherFolio} from '@/lib/bodega/voucher-queue.mjs';

const stateCopy = {
  unavailable:'No se pudo verificar el vale. Vuelve a consultar antes de usarlo como evidencia.',
  not_found:'No encontramos este folio para tu cuenta.',
  training:'Vale de prueba. No cuenta como evidencia operativa del piloto.',
  outside_central:'El vale no pertenece a Bodega Central (002).',
  closed_without_acceptance:'El vale está anulado o rechazado. No acredita la entrega del piloto.',
};

async function readVoucher(uri:string):Promise<unknown> {
  const response = await fetch(uri,{cache:'no-store',credentials:'same-origin'});
  if (!response.ok) throw new Error('No se pudo consultar el vale.');
  return response.json();
}

function amount(value:string|null,unit:string|null) {
  return value!==null && unit!==null ? `${value.replace('.',',')} ${unit}` : 'Sin dato verificable';
}

export function Com02PilotReview({caseReference,cacheScope='standalone'}:{caseReference?:string|null;cacheScope?:string}={}) {
  const embedded=caseReference!==undefined;
  const [input,setInput]=useState('');
  const [localFolio,setFolio]=useState<string|null>(null);
  const folio=embedded?caseReference:localFolio;
  const [invalid,setInvalid]=useState(false);
  const lookup=folio ? `/api/bodega/vales?folio=${encodeURIComponent(folio)}` : null;
  const {data,error,isLoading,isValidating,mutate}=useSWR(lookup?[lookup,cacheScope] as const:null,([url])=>readVoucher(url),{shouldRetryOnError:false,revalidateOnMount:true});
  const result=folio && !isValidating && data!==undefined && !error ? com02PilotReview(data,folio) : null;
  return <section aria-labelledby="com02-pilot-title" className="space-y-4 rounded-xl bg-muted/45 p-4 sm:p-5">
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">COM-02 · Bodega Central</p>
      <h2 id="com02-pilot-title" className="mt-1 text-lg font-semibold">Revisar un vale del piloto</h2>
      <p className="mt-1 text-sm text-muted-foreground">Parte con una OT real. Confirma con el responsable el material, la cantidad, la unidad y quién lo retira.</p>
    </div>
    {!embedded && <form className="space-y-2" onSubmit={event=>{
      event.preventDefault();
      const parsed=parseVoucherFolio(input);
      setInvalid(!parsed);
      if(parsed && parsed===folio) void mutate();
      else setFolio(parsed);
    }}>
      <Label htmlFor="com02-folio">Folio del vale</Label>
      <div className="flex flex-wrap gap-2">
        <Input id="com02-folio" className="w-44 max-w-full" maxLength={22} placeholder="VC-…" value={input}
          aria-invalid={invalid} aria-describedby={invalid?'com02-folio-error':undefined}
          onChange={event=>{setInput(event.target.value);setFolio(null);setInvalid(false);}}/>
        <Button type="submit" variant="outline">Consultar vale</Button>
      </div>
      {invalid && <p id="com02-folio-error" role="alert" className="text-sm text-destructive">Ingresa un folio válido.</p>}
    </form>}
    <div aria-live="polite" className="space-y-3 text-sm">
      {embedded && !folio && <p className="text-muted-foreground">Ingresa y consulta un folio para ver su detalle.</p>}
      {folio && (isLoading || isValidating) && <p>Consultando vale…</p>}
      {error && folio && !isValidating && <p>{stateCopy.unavailable}</p>}
      {result && result.state!=='review' && <p className="font-medium">{stateCopy[result.state]}</p>}
      {result?.state==='review' && <>
        <p className="font-medium">Vale encontrado. El vale por sí solo no acredita recepción de OC ni movimiento de stock.</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div><dt className="text-muted-foreground">OT vinculada al vale</dt><dd>
            {'number' in result.workOrder
              ? <>{result.workOrder.number} · {result.workOrder.state==='historical'?'Histórica, no habilita retiro':result.workOrder.state==='open'?'Abierta':'Estado no confirmado'}</>
              : result.workOrder.state==='not_linked'?'El vale no tiene una OT vinculada':'No se pudo verificar la OT vinculada'}
          </dd></div>
          <div><dt className="text-muted-foreground">Receptor registrado</dt><dd>{result.receiver ?? 'No disponible en esta consulta'}</dd></div>
        </dl>
        {result.lines.length ? <ul className="space-y-2">{result.lines.map(line=><li key={line.id} className="space-y-1 rounded-lg bg-background/60 p-3">
          <p className="font-medium [overflow-wrap:anywhere]">{[line.sku,line.name].filter(Boolean).join(' · ') || 'Material sin identificación visible'}</p>
          <p>Solicitado: {amount(line.requested,line.unit)} · Entrega anotada en el vale: {amount(line.recorded,line.unit)}</p>
          {line.movement?.state==='recorded' && <>
            <p className="font-medium">Salida histórica registrada: {amount(line.movement.quantity,line.unit)} en {line.movement.issueCount} {line.movement.issueCount===1?'movimiento':'movimientos'}.</p>
            {line.movement.withoutIssueCount>0 && <p>{line.movement.withoutIssueCount} {line.movement.withoutIssueCount===1?'entrega anotada sin salida vinculada':'entregas anotadas sin salida vinculada'}.</p>}
          </>}
          {line.movement?.state==='not_linked' && <p className="text-muted-foreground">No se encontró una salida vinculada a esta línea del vale.</p>}
          {line.movement?.state==='unavailable' && <p className="text-muted-foreground">No se pudo verificar el respaldo de salida de esta línea.</p>}
          {line.pending && <p className="font-medium">Entrega pendiente de conciliación de stock.</p>}
        </li>)}</ul> : <p>No hay líneas de material disponibles en esta consulta.</p>}
        {folio && <Link className="inline-block font-medium underline underline-offset-4" href={`/dashboard/bodega/vales?folio=${encodeURIComponent(folio)}`}>Abrir el vale en Bodega</Link>}
      </>}
    </div>
    <details className="text-sm text-muted-foreground">
      <summary className="cursor-pointer font-medium text-foreground">Qué falta para validar el caso</summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>Esteban y el responsable de la OT confirman que el material y el retiro corresponden al trabajo real.</li>
        <li>Compras y Bodega contrastan la línea de OC en Laudus, lo recibido físicamente y lo aceptado.</li>
        <li>Vinculan esa recepción con la línea exacta del vale y comprueban el movimiento publicado y su asignación a la misma OT. Un vale aprobado no demuestra entrega.</li>
      </ol>
      <Link className="mt-2 inline-block font-medium text-foreground underline underline-offset-4" href="/dashboard/compras/flujo#revision-recepcion-com02">Revisar partidas de la OC en Compras</Link>
    </details>
    {!embedded && <Link className="inline-block text-sm font-medium underline underline-offset-4" href={com02CaseHref(result?.state==='review'?folio:null,null)}>Revisar junto a una OC</Link>}
    <p className="text-xs text-muted-foreground">Solo consulta. Una salida histórica no verifica devoluciones, saldo actual ni vínculo con una recepción de OC.</p>
  </section>;
}
