'use client';
import {useState} from 'react';
import type {CorrectiveNext,CorrectivePriority,CorrectiveReason,CorrectiveTier} from '@/lib/gerencia/gantt-corrective-priority.mjs';

const filters=[['all','Todas'],['today','Atender hoy'],['review','Revisar pronto'],['followup','Seguimiento']] as const;
const tierLabel={today:'Atender hoy',review:'Revisar pronto',followup:'Seguimiento'};
const tone={today:'bg-red-500/10 text-red-800 dark:text-red-200',review:'bg-amber-500/15 text-amber-800 dark:text-amber-200',followup:'bg-muted text-muted-foreground'};
const status:Record<string,string>={open:'Pendiente',in_progress:'En curso',blocked:'Bloqueado'};
const areas:Record<string,string>={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const reasons:Record<CorrectiveReason,string>={
  overdue:'Vencido',due_today:'Vence hoy',due_soon:'Vence en 3 días o menos',no_deadline:'Sin fecha registrada',scheduled:'Con fecha programada',
  blocked:'Bloqueo registrado',priority_urgent:'Prioridad urgente',priority_high:'Prioridad alta',
  not_started:'Sin iniciar',no_status_change:'Sin cambio de estado en 4 días o más',recent_postponement:'Plazo extendido en los últimos 7 días',
};
const suggestions:Record<CorrectiveNext,string>={
  unblock:'Acordar cómo quitar el bloqueo con el responsable.',
  recovery:'Confirmar una fecha de recuperación con el responsable.',
  set_deadline:'Acordar un plazo con el responsable.',
  start:'Confirmar el inicio con el responsable.',
  check_progress:'Confirmar avance y próximos pasos con el responsable.',
};
const button='min-h-10 rounded-md bg-muted px-3 text-xs font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground';
const size=8;

export function GanttCorrectivePriority({items}:{items:CorrectivePriority[]}){
  const [filter,setFilter]=useState<CorrectiveTier|'all'>('all');
  const [limit,setLimit]=useState(size);
  const counts=items.reduce((acc,item)=>{acc[item.tier]++;return acc;},{today:0,review:0,followup:0});
  const visible=items.filter(item=>filter==='all'||item.tier===filter);
  return <section aria-label="Priorización de acciones correctivas" className="space-y-3 border-t p-4">
    <div className="flex flex-wrap justify-between gap-2">
      <div><h3 className="font-semibold">Qué atender primero</h3><p className="mt-1 max-w-3xl text-xs text-muted-foreground">Orden recomendado de compromisos activos del Gantt según prioridad registrada, estado y fecha de Chile. No cambia responsables, fechas ni prioridades guardadas.</p></div>
      <a href="/dashboard/acciones" className="text-sm text-primary underline underline-offset-4">Gestionar en Acciones</a>
    </div>
    {items.length>0&&<div role="group" aria-label="Filtrar acciones por recomendación" className="flex flex-wrap gap-2">
      {filters.map(([key,label])=><button type="button" key={key} className={button} aria-pressed={filter===key} onClick={()=>{setFilter(key);setLimit(size);}}>{label} ({key==='all'?items.length:counts[key]})</button>)}
    </div>}
    {!visible.length&&<p role="status" className="text-sm text-muted-foreground">{items.length?'No hay compromisos en este filtro.':'No hay compromisos activos para priorizar.'}</p>}
    {!!visible.length&&<ol className="divide-y rounded-md bg-muted/25">
      {visible.slice(0,limit).map(item=><li className="min-w-0 p-3" key={item.id}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-medium">{item.title}</p>
          <span className={'rounded-md px-2 py-1 text-xs font-medium '+tone[item.tier]}>{tierLabel[item.tier]}</span>
        </div>
        <p className="mt-1 break-words text-xs text-muted-foreground">
          {areas[item.module]??item.module} · {item.assignee} · {status[item.status]??item.status}{item.dueDate&&<> · Vence <time dateTime={item.dueDate}>{item.dueDate}</time></>}
        </p>
        <p className="mt-2 break-words text-xs"><span className="font-medium">Por qué: </span>{item.reasons.map(reason=>reasons[reason]).join(' · ')}{item.days!==null&&item.days<0?' ('+Math.abs(item.days)+' d de atraso)':''}</p>
        <p className="mt-1 break-words text-xs"><span className="font-medium">Siguiente paso: </span>{suggestions[item.next]}</p>
      </li>)}
    </ol>}
    {visible.length>limit&&<button className={button} type="button" onClick={()=>setLimit(current=>current+size)}>Mostrar más ({visible.length-limit})</button>}
  </section>;
}
