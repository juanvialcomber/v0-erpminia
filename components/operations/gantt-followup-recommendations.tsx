'use client';
import {useMemo,useState} from 'react';
import {buildFollowupRecommendations} from '@/lib/gerencia/gantt-followup-recommendations.mjs';
import type {RecurrencePeriod} from '@/lib/gerencia/gantt-recurring-exceptions.mjs';

const areaNames:Record<string,string>={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const button='min-h-10 rounded-md bg-card px-3 text-xs font-medium hover:bg-muted';
const initial=4;

function Dates({dates,label}:{dates:string[];label:string}){
  return <div className="mt-2">
    <p className="font-medium">{label}</p>
    <ul className="mt-1 flex flex-wrap gap-2" aria-label={label}>
      {dates.map(date=><li className="rounded bg-muted px-2 py-1" key={date}><time dateTime={date}>{date}</time></li>)}
    </ul>
  </div>;
}

export function GanttFollowupRecommendations({periods,area='all'}:{periods:RecurrencePeriod[];area?:string}){
  const report=useMemo(()=>buildFollowupRecommendations(periods),[periods]);
  const [expanded,setExpanded]=useState(false);
  if(!report)return null;
  const items=report.recommendations.filter(row=>area==='all'||row.module===area);
  const visible=expanded?items:items.slice(0,initial);
  return <section className="space-y-3 rounded-md bg-muted/25 p-3" aria-label="Seguimiento recomendado del Gantt">
    <div className="flex flex-wrap justify-between gap-2">
      <div>
        <h4 className="text-sm font-semibold">Seguimiento recomendado</h4>
        <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
          Cada sugerencia requiere dos jornadas distintas con el mismo indicador en los últimos 28 días y al menos un compromiso aún activo. Son pasos para revisar, no pronósticos ni causas confirmadas.
        </p>
      </div>
      {visible.length>0&&<a href="/dashboard/acciones" className="text-xs text-primary underline underline-offset-2">Gestionar en Acciones</a>}
    </div>
    <p className="text-xs text-muted-foreground">
      <time dateTime={report.from}>{report.from}</time> al <time dateTime={report.to}>{report.to}</time> · Chile · {report.trackedDays} jornadas con registro{area!=='all'?' · '+(areaNames[area]??area):''}.
    </p>
    {report.excludedCommitments>0&&<p className="text-xs text-amber-800 dark:text-amber-200">Algunos compromisos no se consideran porque su jornada de origen no se pudo verificar.</p>}
    {visible.length===0&&<p role="status" className="text-sm text-muted-foreground">No hay evidencia suficiente para sugerir un seguimiento en esta selección.</p>}
    {visible.length>0&&<ol className="divide-y rounded-md bg-card">
      {visible.map(row=><li key={row.code} className="min-w-0 space-y-2 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0"><p className="break-words text-sm font-medium">{row.action}</p>
            <p className="mt-1 break-words text-xs text-muted-foreground">{areaNames[row.module]??row.module} · {row.label}</p></div>
          <p className="rounded bg-muted px-2 py-1 text-xs">{row.dates.length} jornadas · {row.active} {row.active===1?'activo':'activos'}</p>
        </div>
        <p className="text-xs">{row.confirm}</p>
        <details className="text-xs">
          <summary className="w-fit cursor-pointer text-primary">Ver evidencia de la recomendación</summary>
          <Dates dates={row.dates} label="Jornadas registradas · últimos 28 días"/>
          {row.priorDates.length>0&&<Dates dates={row.priorDates} label="También se registró · 28 días anteriores"/>}
        </details>
      </li>)}
    </ol>}
    {items.length>initial&&<button className={button} type="button" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>
      {expanded?'Ver menos':'Ver todas ('+items.length+')'}
    </button>}
  </section>;
}
