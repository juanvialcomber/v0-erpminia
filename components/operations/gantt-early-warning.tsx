'use client';

import {useState} from 'react';
import {earlyWarningWindow,type EarlyWarning,type EarlyWarningReason} from '@/lib/gerencia/gantt-early-warning.mjs';

const reasons:Record<EarlyWarningReason,string>={
  due_today:'Vence hoy',blocked:'Bloqueado',not_started:'Sin iniciar',high_priority:'Prioridad alta o urgente',
  no_status_change:'Sin cambio de estado en 4 días o más',recent_postponement:'Plazo extendido en los últimos 7 días',
};
const area:Record<string,string>={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const statuses:Record<string,string>={open:'Pendiente',in_progress:'En curso',blocked:'Bloqueado'};
const button='min-h-10 rounded-md border px-3 text-sm font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground';
const levels=[['all','Todas'],['attention','Prioridad hoy'],['watch','Seguimiento']] as const;

export function GanttEarlyWarning({items}:{items:EarlyWarning[]}){
  const [filter,setFilter]=useState<(typeof levels)[number][0]>('all');
  const [limit,setLimit]=useState(8);
  const matches=items.filter(item=>filter==='all'||item.level===filter);
  const attention=items.filter(item=>item.level==='attention').length;
  return <section className="space-y-3 border-t p-4" aria-label="Alertas antes del vencimiento">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="font-semibold">Alertas antes del vencimiento</h3><p className="mt-1 text-xs text-muted-foreground">Compromisos abiertos con señales de riesgo entre hoy y los próximos {earlyWarningWindow} días (Chile). No incluye vencidos ni envía notificaciones.</p></div>
      <a href="/dashboard/acciones" className="text-sm text-primary underline underline-offset-4">Ir a Acciones</a>
    </div>
    {items.length>0&&<div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar alertas por nivel">
      {levels.map(([key,label])=><button key={key} type="button" className={button} aria-pressed={filter===key} onClick={()=>{setFilter(key);setLimit(8);}}>{label} ({key==='all'?items.length:key==='attention'?attention:items.length-attention})</button>)}
    </div>}
    {!matches.length&&<p role="status" className="text-sm text-muted-foreground">{items.length?'No hay alertas en este filtro.':'No se detectaron señales de riesgo en este plazo.'}</p>}
    {!!matches.length&&<ul className="divide-y rounded-md bg-muted/30">
      {matches.slice(0,limit).map(item=><li key={item.id} className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0"><p className="break-words text-sm font-medium">{item.title}</p>
          <p className="mt-1 break-words text-xs text-muted-foreground">{area[item.module]??item.module} · {item.assignee} · {statuses[item.status]??item.status}</p>
          <p className="mt-1 break-words text-xs"><span className="font-medium">Señales: </span>{item.reasons.map(reason=>reasons[reason]).join(' · ')}</p></div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <time className="text-xs tabular-nums text-muted-foreground" dateTime={item.dueDate}>{item.dueDate}</time>
          <span className={'rounded px-2 py-1 text-xs font-medium '+(item.level==='attention'?'bg-amber-500/15 text-amber-800 dark:text-amber-200':'bg-muted text-muted-foreground')}>{item.daysToDue===0?'Hoy':item.daysToDue===1?'Mañana':`En ${item.daysToDue} días`}</span></div>
      </li>)}
    </ul>}
    {matches.length>limit&&<button className={button} type="button" onClick={()=>setLimit(n=>n+8)}>Mostrar más ({matches.length-limit})</button>}
  </section>;
}
