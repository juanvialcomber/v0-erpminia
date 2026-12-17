'use client';
import {useState} from 'react';
import type {GanttUnit} from '@/lib/gerencia/gantt-progress';
export type AcceptanceSummary={unit_key:string;decision:string;reviewer_name:string;created_at:string;comment:string;evidence_reference:string|null};
export function GanttAcceptanceMatrix({units,latest,reviewable}:{units:GanttUnit[];latest:AcceptanceSummary[]|null;reviewable:string[]}){
 const [filter,setFilter]=useState('all');
 const rows=units.map(unit=>{const row=latest?.find(r=>r.unit_key===unit.key);return {unit,row,state:!latest?'unavailable':row?.decision==='accepted'&&row.evidence_reference?.trim()?'accepted':row?.decision==='accepted'?'missing':row?.decision==='changes_requested'?'changes':'pending'};});
 const complete=rows.filter(r=>r.state==='accepted').length;
 const list=rows.filter(r=>filter==='all'||(filter==='accepted'?r.state==='accepted':r.state!=='accepted'));
 const labels:Record<string,string>={accepted:'Aceptada con respaldo',missing:'Aceptación sin respaldo',changes:'Correcciones solicitadas',pending:'Sin decisión registrada',unavailable:'Historial no disponible'};
 return <section className="min-w-0 rounded-lg border bg-card" aria-label="Aceptación operacional por área">
  <div className="flex flex-wrap justify-between gap-3 border-b p-4"><div><h2 className="text-lg font-semibold">Aceptación operacional por área</h2><p className="mt-1 text-xs text-muted-foreground">Decisiones registradas, no porcentajes de desarrollo ni cierre de compromisos.</p></div><div className="text-sm font-medium">{latest?complete+' / '+units.length+' con respaldo':'N/D'}</div></div>
  {!latest&&<p role="alert" className="px-4 pt-3 text-sm text-destructive">No se pudo verificar el historial de todas las áreas.</p>}
  <div className="flex flex-wrap gap-2 p-4">{[['all','Todas'],['pending','Pendientes'],['accepted','Aceptadas']].map(([v,l])=><button key={v} className="min-h-9 rounded border px-3 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={filter===v} onClick={()=>setFilter(v)}>{l}</button>)}</div>
  <div className="divide-y border-t">{list.map(({unit,row,state})=><article className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-start" key={unit.key}><div><a className="font-medium text-primary underline underline-offset-4" href={'#area-'+unit.key}>{unit.name}</a><p className="text-xs text-muted-foreground">Fin plan · {unit.endsOn}</p></div>
   <div className="min-w-0 space-y-1"><span className={'inline-block rounded border px-2 py-1 text-xs '+(state==='accepted'?'text-emerald-700 dark:text-emerald-300':state==='changes'||state==='missing'?'text-amber-700 dark:text-amber-300':'text-muted-foreground')}>{labels[state]}</span>{row&&<><p className="break-words text-xs">{row.reviewer_name} · {row.created_at.slice(0,10)}</p>{row.evidence_reference&&<p className="break-words text-xs text-muted-foreground">Respaldo: {row.evidence_reference}</p>}</>}</div>
   <a className="text-xs underline underline-offset-4" href={'#area-'+unit.key}>{reviewable.includes(unit.key)?'Revisar área':'Ver detalle'}</a></article>)}</div>
   {!list.length&&<p className="p-4 text-sm text-muted-foreground">No hay áreas en esta selección.</p>}
 </section>;
}
