'use client';
import {useState} from 'react';
import useSWR from 'swr';
type Payload={day:string;asOf:string;total:number;offset:number;items:{id:string;label:string;detail:string;date:string|null;href:string|null}[]};
export function GanttExceptionSourceRecords({code,expected}:{code:string;expected:number}){
 const [offset,setOffset]=useState(0);
 const {data,error,isLoading,mutate}=useSWR<Payload>('/api/gerencia/operational-exceptions/sources?code='+encodeURIComponent(code)+'&offset='+offset,async url=>{const res=await fetch(url,{credentials:'include',cache:'no-store'});const body=await res.json();if(!res.ok)throw Error(body.error||'No disponible');return body;},{revalidateOnFocus:false});
 return <div className="space-y-2 rounded border bg-muted/20 p-3" aria-label="Registros de origen">
   <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-medium">Registros de origen</h4><button type="button" className="text-xs underline" onClick={()=>void mutate()}>Actualizar registros</button></div>
   {isLoading&&<p role="status" className="text-xs">Consultando…</p>}
   {error&&<p role="alert" className="text-xs text-destructive">{error.message}</p>}
   {data&&!error&&<><p className="text-xs text-muted-foreground">Consulta actual · {data.day} · {data.total} registros{data.total!==expected?' (el indicador cambió desde la consulta anterior)':''}. No es un respaldo histórico.</p>
   <div className="max-h-80 divide-y overflow-auto rounded border bg-card">{data.items.map(r=><div key={r.id} className="min-w-0 p-2 text-xs"><div className="flex flex-wrap justify-between gap-1">{r.href?<a className="break-all font-medium text-primary underline" href={r.href}>{r.label}</a>:<strong className="break-all">{r.label}</strong>}{r.date&&<span className="text-muted-foreground">{r.date}</span>}</div>{r.detail&&<p className="break-words text-muted-foreground">{r.detail}</p>}{r.label!==r.id&&<p className="break-all text-muted-foreground">ID: {r.id}</p>}</div>)}</div>
   {!data.items.length&&<p className="text-xs text-muted-foreground">Sin registros coincidentes.</p>}
   <div className="flex flex-wrap justify-between gap-2 text-xs"><button className="rounded border px-2 py-1 disabled:opacity-50" disabled={offset===0} onClick={()=>setOffset(x=>x-50)}>Anterior</button><span>{data.items.length?offset+1:0}–{offset+data.items.length} / {data.total}</span><button className="rounded border px-2 py-1 disabled:opacity-50" disabled={offset+50>=data.total||offset>=10000} onClick={()=>setOffset(x=>x+50)}>Siguiente</button></div></>}
 </div>;
}
