'use client';
import {useState} from 'react';
import {persistentBlockedDays,persistentOverdueDays,type PersistentEscalation} from '@/lib/gerencia/gantt-persistent-escalation.mjs';

const filters=[['all','Todos'],['overdue','Atraso persistente'],['blocked','Bloqueo persistente']] as const;
const label={both:'Atraso y bloqueo',overdue:'Atraso persistente',blocked:'Bloqueo persistente'};
const areaNames:Record<string,string>={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const button='min-h-10 rounded-md bg-muted px-3 text-xs font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground';
const size=8;

export function GanttPersistentEscalation({items}:{items:PersistentEscalation[]}){
  const [filter,setFilter]=useState<(typeof filters)[number][0]>('all');
  const [limit,setLimit]=useState(size);
  const overdueCount=items.filter(item=>item.kind==='overdue'||item.kind==='both').length;
  const blockedCount=items.filter(item=>item.kind==='blocked'||item.kind==='both').length;
  const visible=items.filter(item=>filter==='all'||item.kind===filter||item.kind==='both');
  return <section className="space-y-3 border-t p-4" aria-label="Desviaciones persistentes para Gerencia">
    <div className="flex flex-wrap justify-between gap-2">
      <div><h3 className="font-semibold">Desviaciones persistentes para Gerencia</h3>
        <p className="mt-1 text-xs text-muted-foreground">Compromisos activos con {persistentOverdueDays} o más días de atraso sin cierre (el conteo se reinicia si se reabre) o {persistentBlockedDays} o más días seguidos en estado bloqueado. Días calendario de Chile. Esta vista no envía avisos.</p></div>
      <a href="/dashboard/acciones" className="text-sm text-primary underline underline-offset-4">Gestionar en Acciones</a>
    </div>
    {items.length>0&&<div role="group" aria-label="Filtrar desviaciones persistentes" className="flex flex-wrap gap-2">
      {filters.map(([key,text])=><button key={key} type="button" className={button} aria-pressed={filter===key} onClick={()=>{setFilter(key);setLimit(size);}}>
        {text} ({key==='all'?items.length:key==='overdue'?overdueCount:blockedCount})
      </button>)}
    </div>}
    {!visible.length&&<p role="status" className="text-sm text-muted-foreground">{items.length?'No hay desviaciones en este filtro.':'Ningún compromiso activo cumple estos umbrales.'}</p>}
    {visible.length>0&&<ol className="divide-y rounded-md bg-muted/25">
      {visible.slice(0,limit).map(item=><li key={item.id} className="min-w-0 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 break-words text-sm font-medium">{item.title}</p>
          <span className={'rounded-md px-2 py-1 text-xs font-medium '+(item.kind==='both'?'bg-red-500/10 text-red-800 dark:text-red-200':'bg-amber-500/15 text-amber-800 dark:text-amber-200')}>{label[item.kind]}</span>
        </div>
        <p className="mt-1 break-words text-xs text-muted-foreground">{areaNames[item.module]??item.module} · {item.assignee}</p>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {item.overdueDays!==null&&<p><span className="font-medium">{item.overdueDays} d de atraso</span>{item.dueDate&&<> · Venció el <time dateTime={item.dueDate}>{item.dueDate}</time></>}{item.reopenedOn&&item.daysUnresolved!==item.overdueDays&&<> · {item.daysUnresolved} d desde la reapertura</>}</p>}
          {item.blockedDays!==null&&<p><span className="font-medium">{item.blockedDays} d bloqueado</span>{item.blockedSince&&<> · Desde el <time dateTime={item.blockedSince}>{item.blockedSince}</time></>}</p>}
        </div>
      </li>)}
    </ol>}
    {visible.length>limit&&<button type="button" className={button} onClick={()=>setLimit(n=>n+size)}>Mostrar más ({visible.length-limit})</button>}
  </section>;
}
