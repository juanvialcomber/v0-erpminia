'use client';
import {useState} from 'react';
import useSWR from 'swr';
import {compareGanttSourceRead} from '@/lib/gerencia/gantt-exception-origin.mjs';

type Payload={day:string;asOf:string;total:number;offset:number;items:{id:string;label:string;detail:string;date:string|null;href:string|null}[]};
const pageSize=50, maxOffset=10000;
const time=new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',hour:'2-digit',minute:'2-digit'});

export function GanttExceptionSourceRecords({code,recordedDay,expected}:{code:string;recordedDay?:string;expected?:number}){
 const [offset,setOffset]=useState(0);
 const url='/api/gerencia/operational-exceptions/sources?'+new URLSearchParams({code,offset:String(offset)});
 const {data,error,isLoading,isValidating,mutate}=useSWR<Payload>([url,recordedDay??null],async ([sourceUrl]:[string,string|null])=>{
   const res=await fetch(sourceUrl,{credentials:'include',cache:'no-store'});
   const body=await res.json();
   if(!res.ok)throw Error(body.error||'No se pudo consultar la fuente.');
   return body;
 },{revalidateOnFocus:false});
 const comparison=data?compareGanttSourceRead(recordedDay,expected,data):'unverified';
 const asOf=data&&Number.isFinite(Date.parse(data.asOf))?time.format(new Date(data.asOf)):null;
 const lastItem=data?data.offset+data.items.length:0;
 return <section className="space-y-2 rounded bg-muted/25 p-3" aria-label="Registros de origen actuales">
   <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-medium">Registros de origen actuales</h4>
     <button type="button" className="min-h-9 text-xs underline disabled:opacity-50" disabled={isValidating} onClick={()=>void mutate()}>{isValidating?'Actualizando…':'Actualizar registros'}</button></div>
   {isLoading&&<p role="status" className="text-xs">Consultando…</p>}
   {error&&<p role="alert" className="text-xs text-destructive">{error.message}</p>}
   {data&&!error&&<>
     <p className="text-xs text-muted-foreground">Última consulta · Jornada Chile · <time dateTime={data.day}>{data.day}</time>{asOf&&<> · {asOf}</>} · {data.total} registros actuales. Esta lista no es un respaldo histórico.</p>
     {comparison==='different_day'&&<p role="status" className="text-xs text-amber-800 dark:text-amber-200">La jornada de origen era {recordedDay}. No se comparan recuentos entre jornadas.</p>}
     {comparison==='changed_count'&&<p role="status" className="text-xs text-amber-800 dark:text-amber-200">El recuento de esta jornada cambió de {expected} a {data.total} desde la consulta anterior.</p>}
     {!!data.items.length&&<ul className="max-h-80 divide-y overflow-auto rounded bg-card" aria-label="Registros devueltos en esta página">{data.items.map(r=><li key={r.id} className="min-w-0 p-2 text-xs"><div className="flex flex-wrap justify-between gap-1">{r.href?<a className="break-all font-medium text-primary underline" href={r.href}>{r.label}</a>:<strong className="break-all">{r.label}</strong>}{r.date&&<span className="text-muted-foreground">{r.date}</span>}</div>{r.detail&&<p className="break-words text-muted-foreground">{r.detail}</p>}{r.label!==r.id&&<p className="break-all text-muted-foreground">ID: {r.id}</p>}</li>)}</ul>}
     {!data.items.length&&<p className="text-xs text-muted-foreground">{data.total?'Esta página ya no contiene registros. Vuelve a la anterior.':'Sin registros coincidentes en la consulta actual.'}</p>}
     {(data.total>pageSize||offset>0)&&<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
       <button type="button" className="min-h-9 rounded bg-card px-2 disabled:opacity-50" disabled={isValidating||offset===0} onClick={()=>setOffset(x=>Math.max(0,x-pageSize))}>Anterior</button>
       <span>{data.items.length?data.offset+1+'–'+lastItem:'Sin resultados en esta página'} / {data.total}</span>
       <button type="button" className="min-h-9 rounded bg-card px-2 disabled:opacity-50" disabled={isValidating||offset+pageSize>=data.total||offset>=maxOffset} onClick={()=>setOffset(x=>Math.min(maxOffset,x+pageSize))}>Siguiente</button></div>}
   </>}
 </section>;
}
