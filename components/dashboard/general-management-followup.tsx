'use client';

import Link from 'next/link';
import {useState} from 'react';
import useSWR from 'swr';
import {ArrowRight} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {followupScope,followupSignals,ganttFollowupHref,type GeneralManagementFollowup} from '@/lib/gerencia/general-management-followup.mjs';

const dateOnly=new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const load=async([url]:[string,string,string])=>{
  const result=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!result.ok)throw new Error('Seguimiento no verificable');
  return await result.json() as GeneralManagementFollowup;
};

export function GeneralManagementFollowupPanel({canRead,session,day}:{canRead:boolean;session:readonly [string,string]|null;day:string}){
  const [open,setOpen]=useState(false);
  const source=useSWR<GeneralManagementFollowup>(
    canRead&&open&&session?['/api/gerencia/gantt-performance?scope='+followupScope,...session]:null,
    load,{shouldRetryOnError:false,revalidateOnFocus:true},
  );
  // If midnight in Chile passed, the previous snapshot is not today's picture.
  const current=source.data?.day===day&&Array.isArray(source.data?.areas)?source.data:null;
  const stale=Boolean(source.data?.day&&source.data.day!==day);
  return <section aria-labelledby="gerencia-pulso" className="space-y-3 rounded-lg bg-muted/40 p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="gerencia-pulso" className="text-lg font-semibold">Seguimiento de compromisos por área</h2>
        <p className="mt-1 text-sm text-muted-foreground">Una lectura aparte de tu agenda. Muestra compromisos registrados en la Carta Gantt, no toda la ejecución de cada área.</p></div>
      {canRead?<Button size="sm" variant="outline" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
        {open?'Ocultar seguimiento':'Ver seguimiento'}
      </Button>:null}
    </div>
    {!canRead&&<p className="text-sm text-muted-foreground">Esta cuenta no tiene acceso a la revisión global del Gantt. La agenda personal se mantiene disponible.</p>}
    {canRead&&open&&<div className="space-y-3">
      {source.error||stale?<div role="alert" className="rounded-md bg-card p-3 text-sm">
        <p>{stale?'Cambió el día en Chile. El corte anterior no se muestra como vigente.':'No se pudo verificar el seguimiento de las áreas. Eso no equivale a cero pendientes.'}</p>
        <button type="button" disabled={source.isValidating} onClick={()=>void source.mutate()} className="mt-2 min-h-8 underline underline-offset-4">Actualizar seguimiento</button>
      </div>:!current?<p role="status" className="rounded-md bg-card p-3 text-sm">Consultando el corte Gantt…</p>:<>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <p>Corte Chile · <time dateTime={current.day}>{dateOnly.format(new Date(current.day+'T12:00:00Z'))}</time></p>
          <Link href="/dashboard/gerencia/avance-gantt" prefetch={false} className="font-medium underline underline-offset-4">Abrir Carta Gantt</Link>
        </div>
        {current.areas.every(area=>area.registered===0)?<p className="rounded-md bg-card p-3 text-sm">No hay compromisos registrados en la Carta Gantt de estas áreas.</p>:null}
        {!current.verificationAvailable?<p role="status" className="text-xs text-muted-foreground">La verificación de cierres no está disponible; no se muestra como cero.</p>:null}
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {current.areas.map(area=><li className="min-w-0 space-y-3 rounded-md bg-card p-4" key={area.key}>
            <h3 className="text-sm font-semibold">{area.name}</h3>
            {area.registered===0?<p className="text-xs text-muted-foreground">Sin compromisos registrados</p>:<>
              <dl className="grid grid-cols-3 gap-1 text-xs">
                {[[area.active,'Activos'],[area.overdue,'Vencidos'],[area.blocked,'Bloqueados']].map(([value,label])=><div key={label}>
                  <dt className="text-muted-foreground">{label}</dt><dd className="text-base font-semibold tabular-nums">{value}</dd>
                </div>)}
              </dl>
              {area.pendingClosure!==null&&area.completed>0?<p className="text-xs text-muted-foreground">{area.pendingClosure} de {area.completed} cierres sin verificar</p>:null}
              {area.focus?<p className="break-words text-xs"><strong>{area.focus.title}</strong><br/>{area.focus.assignee}</p>:null}
              {area.signal?<Link prefetch={false} href={ganttFollowupHref(area.key,area.signal)} aria-label={area.name+': '+followupSignals[area.signal]} className="inline-flex min-h-8 items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
                {followupSignals[area.signal]} <ArrowRight className="h-4 w-4" aria-hidden="true"/>
              </Link>:null}
            </>}
          </li>)}
        </ul>
        <p className="text-xs text-muted-foreground">Un compromiso puede estar vencido y bloqueado al mismo tiempo. Los dos conteos no se suman.</p>
      </>}
    </div>}
  </section>;
}
