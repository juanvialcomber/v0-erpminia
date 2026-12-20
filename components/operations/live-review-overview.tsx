'use client';

import type {ReviewEvidence} from '@/lib/gerencia/operational-review-evidence';
import {useState} from 'react';
const stateLabels={available:'Consulta completa',partial:'Consulta parcial',unavailable:'No disponible',restricted:'Acceso restringido'};
const fmt=new Intl.NumberFormat('es-CL');
const stamp=new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Santiago'});
export function LiveReviewOverview({areas,asOf,refreshing=false,onRefresh}:{areas:ReviewEvidence|undefined;asOf:string|undefined;refreshing?:boolean;onRefresh:()=>void}){
  const [scope,setScope]=useState('all');
  const list=areas??[];
  const visible=scope==='available'?list.filter(a=>a.state==='available'||a.state==='partial'):list;
  return <section className="min-w-0 rounded-lg border bg-card" aria-label="Evidencia operacional actual">
    <div className="flex flex-wrap justify-between gap-3 border-b p-4">
      <div><h2 className="text-lg font-semibold">Evidencia operacional actual</h2>
        <p className="text-xs text-muted-foreground">{asOf?'Consultado '+stamp.format(new Date(asOf))+' · Chile':'Sin consulta disponible'}</p></div>
      <button type="button" disabled={refreshing} onClick={onRefresh} className="min-h-10 rounded-md border px-3 text-sm font-medium disabled:opacity-50">{refreshing?'Actualizando…':'Actualizar evidencia'}</button>
    </div>
    <p className="px-4 pt-3 text-xs text-muted-foreground">Indicadores de las fuentes registradas. No modifican el avance aprobado de la carta Gantt.</p>
    <div className="flex flex-wrap gap-2 px-4 py-3">
      {[['all','Todas las áreas'],['available','Con datos']].map(([key,label])=><button key={key} type="button" aria-pressed={scope===key} onClick={()=>setScope(key)} className="min-h-9 rounded-md border px-3 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground">{label}</button>)}
    </div>
    <div className="grid gap-3 rounded-b-lg border-t p-3 md:grid-cols-2 xl:grid-cols-3">
      {visible.map(area=><article key={area.key} className="min-w-0 space-y-3 rounded-md border bg-card p-4">
        <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{area.name}</h3><span className={'rounded border px-2 py-1 text-xs '+(area.state==='available'?'text-muted-foreground':'text-amber-700 dark:text-amber-300')}>{stateLabels[area.state]}</span></div>
        <dl className="space-y-2">{area.metrics.map(m=><div key={m.label} className="flex items-baseline justify-between gap-3 border-b pb-2"><dt className="text-sm text-muted-foreground">{m.label}</dt><dd className="shrink-0 text-lg font-semibold tabular-nums">{m.value===null?'N/D':fmt.format(m.value)}</dd></div>)}</dl>
        {area.state==='restricted'?<p className="text-xs text-muted-foreground">Tu perfil no permite consultar esta fuente.</p>:<><p className="text-xs text-muted-foreground">{area.note}</p><a className="inline-block text-xs font-medium text-primary underline underline-offset-4" href={area.href}>Consultar módulo</a></>}
      </article>)}
      {!visible.length&&<p role="status" className="bg-card p-4 text-sm text-muted-foreground">No hay evidencia disponible para esta selección.</p>}
    </div>
  </section>;
}
