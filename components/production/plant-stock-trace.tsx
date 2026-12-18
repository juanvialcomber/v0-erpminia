'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { PlantStockTrace as Trace } from '@/lib/production/plant-stock-trace.mjs';

type Result = {start:string|null;end:string|null;trace:Trace|null};
async function read<T>(url:string):Promise<T> {
  const result = await fetch(url,{credentials:'include',cache:'no-store'});
  const body = await result.json().catch(()=>null);
  if (!result.ok || !body) throw new Error(body?.error || 'No se pudo consultar la evidencia.');
  return body;
}
const reasons = {
  paired: 'Ambos registros disponibles',
  missing_stock: 'Sin stock del día',
  duplicate_stock: 'Más de un stock para el día',
  unverified_stock: 'Stock sin respaldo verificable',
  transport_overlap: 'Fuentes de transporte superpuestas',
  missing_transport: 'Sin transporte verificable',
};
const dates = new Intl.DateTimeFormat('es-CL',{dateStyle:'short',timeZone:'UTC'});
function dateLabel(value:string) {
  return dates.format(new Date(value+'T12:00:00Z'));
}
function tons(raw:string|null,signed=false) {
  if (raw === null || !/^-?\d+(?:\.\d+)?$/.test(raw)) return 'Sin dato';
  const [whole, decimals] = raw.replace(/^-/,'').split('.');
  return (raw.startsWith('-')?'−':signed && raw!=='0'?'+':'') + BigInt(whole).toLocaleString('es-CL') +
    (decimals ? ',' + decimals : '') + ' t';
}
type Candidates = {available:boolean;hasMore:boolean;candidates:{number:string|null;file:string;sheet:string|null;row:number|null;amount:string}[]};
function SameWeightTrips({date}:{date:string}) {
  const [requested,setRequested]=useState(false);
  const params=new URLSearchParams({desde:date,hasta:date,modo:'viajes'});
  const {data,error,isLoading,mutate}=useSWR<Candidates>(requested?'/api/produccion/planta-stock-trace?'+params:null,read,{shouldRetryOnError:false,revalidateOnFocus:false});
  return <div className="space-y-2 pt-2">
    <Button type="button" size="sm" variant="outline" onClick={()=>{if(requested)void mutate();else setRequested(true);}}>Buscar viajes del mismo peso</Button>
    {isLoading&&<p role="status">Consultando el detalle de transporte…</p>}
    {error&&<p role="alert">No se pudieron verificar los viajes. Reintenta la consulta.</p>}
    {!error&&data&&(data.available ?
      <div className="space-y-1">
        {data.candidates.length?<ul className="space-y-1">
          {data.candidates.map((item,index)=><li className="break-words" key={index}>Viaje {item.number||'sin folio'} · {tons(item.amount)} · {item.file} · {item.sheet||'sin hoja'}{item.row?' · fila '+item.row:''}</li>)}
        </ul>:<p>No hay un viaje validado con ese peso exacto en el archivo TM de ese día.</p>}
        {data.hasMore&&<p>Se muestran las primeras cinco coincidencias.</p>}
        <p className="font-medium">Una coincidencia de peso orienta la revisión: no prueba que falte la recepción del viaje.</p>
      </div>:<p>El día no tiene una diferencia positiva con fuente histórica verificable.</p>)}
  </div>;
}
function TraceResults({trace,start,end}:{trace:Trace;start:string;end:string}) {
  const [changedOnly,setChangedOnly]=useState(false);
  const rows=changedOnly?trace.daily.filter(row=>row.nominalDelta!==null&&row.nominalDelta!=='0'):trace.daily;
  const {stock,comparison}=trace;
  return <div className="space-y-3">
    <p className="text-sm font-medium">{dateLabel(start)} a {dateLabel(end)} · {comparison.days} de {comparison.totalDays} días con transporte y recepción comparables en fecha</p>
    <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {([
        ['Transporte registrado',tons(comparison.moved),'Solo fechas con ambos registros'],
        ['Recepción en planilla',tons(comparison.received),'Las mismas fechas'],
        ['Diferencia nominal',tons(comparison.nominalDelta,true),comparison.days ? comparison.discrepantDays+' día(s) con diferencias' : 'Sin cruce verificable'],
        ['Residual interno de la planilla',tons(stock.residual,true),stock.complete ? 'Aritmética de la planilla, no recepción independiente' : 'Faltan días con respaldo de stock'],
      ] as const).map(([label,value,note])=><div className="rounded-md bg-muted/40 p-3" key={label}>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-1 font-semibold tabular-nums">{value}</dd>
        <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>
      </div>)}
    </dl>
    {stock.complete && <p className="text-xs text-muted-foreground">Planilla: apertura {tons(stock.opening)} + recepción {tons(stock.receipts)} − consumo {tons(stock.consumption)}; saltos entre cierres y aperturas {tons(stock.continuity,true)}; cierre informado {tons(stock.closing)}.</p>}
    <p className="text-xs text-muted-foreground">La diferencia es entre registros: no acredita pérdida ni recepción faltante. Antes de resolverla, coteja los comprobantes y confirma que la base de peso sea la misma.</p>
    <div>
      <Button type="button" size="sm" variant={changedOnly?'secondary':'outline'} aria-pressed={changedOnly} disabled={!comparison.discrepantDays}
        onClick={()=>setChangedOnly(value=>!value)}>{changedOnly?'Ver todos los días':'Solo días con diferencia'}</Button>
      <div className="mt-2 grid gap-2 md:grid-cols-2">
        {rows.map(row=><details key={row.date} className="min-w-0 rounded-md bg-muted/40 p-3 text-sm">
          <summary className="cursor-pointer"><span className="font-medium">{dateLabel(row.date)} · </span>
            {row.nominalDelta!==null?tons(row.nominalDelta,true):reasons[row.status]}</summary>
          <div className="mt-2 space-y-1 text-xs">
            <p>Transporte {row.transportSource==='historical'?'(TM histórico)':row.transportSource==='manual'?'(registro manual)':''}: {tons(row.transported)} · Recepción de planilla: {tons(row.received)}</p>
            <p>Apertura: {tons(row.opening)} · Consumo: {tons(row.treatedAsConsumption)} · Cierre: {tons(row.closing)}</p>
            <p>Residual de la planilla: {tons(row.stockResidual,true)}</p>
            <p className="break-words text-muted-foreground">{row.source
              ? `${row.source.file} · ${row.source.sheet} · fila ${row.source.row}${row.source.cells?' · '+row.source.cells:''}`
              : 'Sin hoja y fila verificadas para el stock.'}</p>
            {row.transportSource==='historical' && row.nominalDelta && row.nominalDelta!=='0' &&
              !row.nominalDelta.startsWith('-') && <SameWeightTrips date={row.date}/>}
          </div>
        </details>)}
      </div>
    </div>
  </div>;
}

export function PlantStockTrace() {
  const [open,setOpen]=useState(false);
  const [start,setStart]=useState<string|null>(null);
  const [end,setEnd]=useState<string|null>(null);
  const [applied,setApplied]=useState<{start:string;end:string}|null>(null);
  const url='/api/produccion/planta-stock-trace'+(applied?'?'+new URLSearchParams({desde:applied.start,hasta:applied.end}):'');
  const {data,error,isLoading,mutate}=useSWR<Result>(open?url:null,read,{revalidateOnFocus:false,shouldRetryOnError:false});
  const from=start??data?.start??'';
  const through=end??data?.end??'';
  return <details className="rounded-lg bg-card" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Cotejar transporte con recepción registrada</summary>
    <div className="space-y-3 px-4 pb-4">
      <p className="text-sm text-muted-foreground">Compara por fecha con el stock de Planta y consulta la hoja y la fila de respaldo. Consulta de solo lectura.</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{
        event.preventDefault();
        if(!from||!through)return;
        if(applied?.start===from&&applied?.end===through)void mutate();
        else setApplied({start:from,end:through});
      }}>
        <label className="space-y-1 text-xs"><span>Desde</span><Input type="date" aria-label="Desde" value={from} onChange={event=>setStart(event.target.value)}/></label>
        <label className="space-y-1 text-xs"><span>Hasta</span><Input type="date" aria-label="Hasta" value={through} onChange={event=>setEnd(event.target.value)}/></label>
        <Button type="submit" variant="outline" size="sm" disabled={!from||!through||from>through}>Consultar período</Button>
        {applied&&<Button type="button" variant="ghost" size="sm" onClick={()=>{setStart(null);setEnd(null);setApplied(null);}}>Volver al corte sugerido</Button>}
      </form>
      {error ? <div role="alert" className="space-y-1 text-sm"><p>{error.message}</p><Button type="button" variant="outline" size="sm" onClick={()=>void mutate()}>Reintentar</Button></div> :
        isLoading ? <p role="status" className="text-sm text-muted-foreground">Consultando la planilla y el transporte…</p> :
        data?.trace&&data.start&&data.end ? <TraceResults key={data.start+data.end} trace={data.trace} start={data.start} end={data.end}/> :
        data ? <p className="text-sm text-muted-foreground">Aún no hay un corte sugerido. Puedes consultar por fechas.</p> : null}
    </div>
  </details>;
}
