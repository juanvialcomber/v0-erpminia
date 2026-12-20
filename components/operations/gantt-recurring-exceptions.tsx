'use client';
import {useState} from 'react';
import {GanttFollowupRecommendations} from './gantt-followup-recommendations';
import type {RecurrencePeriod} from '@/lib/gerencia/gantt-recurring-exceptions.mjs';

const areas:Record<string,string>={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const button='min-h-10 rounded-md bg-muted px-3 text-xs font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground';

export function GanttRecurringExceptions({periods}:{periods:RecurrencePeriod[]}){
  const [days,setDays]=useState(28);
  const [showAll,setShowAll]=useState(false);
  const [area,setArea]=useState('all');
  const period=periods.find(item=>item.days===days)??periods[0];
  if(!period)return null;
  const modules=[...new Set(period.entries.map(entry=>entry.module))].sort();
  const shown=period.entries.filter(entry=>(showAll||entry.evidenceDays.length>1)&&(area==='all'||entry.module===area));
  return <section className="space-y-3 border-t p-4" aria-label="Excepciones recurrentes del Gantt">
    <div>
      <h3 className="font-semibold">Excepciones recurrentes del Gantt</h3>
      <p className="mt-1 max-w-3xl text-xs text-muted-foreground">Agrupa los indicadores de origen con compromisos registrados. El mismo indicador cuenta una sola vez por jornada, aunque tenga varios responsables. Las jornadas sin registros no acreditan ausencia de problemas; el indicador no identifica la causa raíz.</p>
    </div>
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Período de observación">
        {periods.map(item=><button className={button} type="button" key={item.days} aria-pressed={period.days===item.days} onClick={()=>{setDays(item.days);setArea('all');}}>Últimos {item.days} días</button>)}
      </div>
      <label className="grid gap-1 text-xs font-medium">Área
        <select className="min-h-10 rounded-md border bg-background px-2 text-sm" value={area} onChange={e=>setArea(e.target.value)}>
          <option value="all">Todas las áreas</option>{modules.map(module=><option key={module} value={module}>{areas[module]??module}</option>)}
        </select>
      </label>
      <label className="flex min-h-10 items-center gap-2 text-xs"><input type="checkbox" checked={showAll} onChange={e=>setShowAll(e.target.checked)}/> Incluir indicadores con una sola jornada</label>
    </div>
    <p className="text-xs text-muted-foreground" role="status">
      {period.from} al {period.to} · Chile · {period.trackedDays} jornadas con registro · {period.linkedCommitments} compromisos vinculados · {period.recurringTypes} indicadores recurrentes
    </p>
    {period.excludedCommitments>0&&<p className="text-xs font-medium text-amber-800 dark:text-amber-200">Compromisos excluidos por jornada de origen no verificable: {period.excludedCommitments}.</p>}
    {!shown.length&&<p className="text-sm text-muted-foreground">{period.trackedDays===0?'No hay jornadas con registros vinculados en este período.':showAll?'No hay indicadores para el área seleccionada.':'No hay indicadores repetidos para esta selección.'}</p>}
    {!!shown.length&&<ul className="divide-y rounded-md bg-muted/25">
      {shown.map(entry=><li key={entry.code} className="min-w-0 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="break-words text-sm font-medium">{entry.label}</p>
            <p className="mt-1 break-words text-xs text-muted-foreground">{areas[entry.module]??entry.module} · {entry.commitments} compromisos vinculados · {entry.active} activos hoy</p>
          </div>
          <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium">{entry.evidenceDays.length} {entry.evidenceDays.length===1?'jornada':'jornadas'}</span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{entry.evidenceDays.length===1?'Observado el':'Primera y última jornada:'} <time dateTime={entry.firstSeen}>{entry.firstSeen}</time>{entry.lastSeen!==entry.firstSeen&&<> · <time dateTime={entry.lastSeen}>{entry.lastSeen}</time></>}</p>
        <details className="mt-2 text-xs">
          <summary className="w-fit cursor-pointer text-primary">Ver jornadas de origen</summary>
          <ul aria-label={'Jornadas de origen: '+entry.label} className="mt-2 flex flex-wrap gap-2">
            {entry.evidenceDays.map(date=><li key={date} className="rounded bg-muted px-2 py-1"><time dateTime={date}>{date}</time></li>)}
          </ul>
        </details>
      </li>)}
    </ul>}
    <GanttFollowupRecommendations key={area} periods={periods} area={area}/>
  </section>;
}
