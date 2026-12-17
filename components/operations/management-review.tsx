'use client';
import {useState} from 'react';
import type {GanttUnit} from '@/lib/gerencia/gantt-progress';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';
const sources:Record<string,string>={
  mantenimiento:'/dashboard/mantenimiento/ordenes-trabajo',bodega:'/dashboard/bodega/materiales-mantenimiento',
  compras:'/dashboard/compras/flujo',finanzas:'/dashboard/finanzas/trazabilidad',rrhh:'/dashboard/rrhh',
  hse:'/dashboard/sostenibilidad/prevencion-riesgos/capacitaciones',legal:'/dashboard/legal/control-contractual',
  minas:'/dashboard/produccion/minas',planta:'/dashboard/produccion/planta-metalurgia',
  laboratorio:'/dashboard/produccion/quimica',geologia:'/dashboard/produccion/geologia',
  despacho:'/dashboard/produccion/despachos',ingenieria:'/dashboard/ingenieria',
};
export function ManagementReview({units,reviewers}:{units:GanttUnit[];reviewers:Record<string,string>}) {
  const [scope,setScope]=useState('all');
  const today=currentChileDate();
  const pending=units.filter(u=>u.gates.some(g=>g.state!=='verified')||!u.reviewedAt);
  const overdue=pending.filter(u=>u.endsOn<today);
  const visible=(scope==='overdue'?overdue:pending).sort((a,b)=>a.endsOn.localeCompare(b.endsOn));
  return <section className="overflow-hidden rounded-lg border bg-card" aria-label="Pendientes de gestión">
    <div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><h2 className="text-lg font-semibold">Pendientes de gestión</h2><p className="text-xs text-muted-foreground">Según el plan y sus revisiones registradas</p></div>
      <div className="flex flex-wrap gap-2">{[['all','Pendientes',pending.length],['overdue','Plazo del plan vencido',overdue.length]].map(([key,label,count])=><button type="button" key={key} aria-pressed={scope===key} className="rounded-md border p-2 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground" onClick={()=>setScope(String(key))}>{label} · {count}</button>)}</div></div>
    <div className="divide-y border-t">{visible.map(u=><article key={u.key} className="grid gap-2 p-4 text-sm md:grid-cols-[150px_1fr_175px]">
      <div><a href={'#area-'+u.key} className="font-semibold text-primary underline">{u.name}</a><p className="text-xs text-muted-foreground">Fin plan · {u.endsOn}</p></div>
      <div><p>{u.nextDelivery}</p>{u.blocker&&<p className="mt-1 text-xs text-muted-foreground">{u.blocker}</p>}</div>
      <div className="text-xs"><p className="font-medium">Último revisor</p><p className="text-muted-foreground">{reviewers[u.key]||'Sin registro de revisor'}</p>{sources[u.key]&&<a className="mt-2 inline-block text-primary underline" href={sources[u.key]}>Consultar módulo</a>}</div>
    </article>)}</div>
    {!visible.length&&<p className="p-4 text-sm text-muted-foreground">Sin áreas en esta selección.</p>}
  </section>
}
