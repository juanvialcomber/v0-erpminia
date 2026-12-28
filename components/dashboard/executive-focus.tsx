'use client';
import Link from 'next/link';
import {useState,type ReactNode} from 'react';
import {ArrowRight,AlertTriangle} from 'lucide-react';
import {executiveActions,equipmentReportAnchor,executiveActionGroups,executiveSourceGaps,executiveTripPlanSummary,executiveActionMatches,executiveInitialActions,executiveFollowUp} from '@/lib/gerencia/executive-actions.mjs';
import useSWR from 'swr';
import {StatePanel} from '@/components/ui/state-panel';
import {GerenciaCostControl} from './gerencia-cost-control';
import type {ManagementFocus,ReportState,ReportedGradeDay,GradeDay} from '@/lib/gerencia/executive-focus.mjs';
const clock=new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'});
const day=new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const amount=new Intl.NumberFormat('es-CL',{maximumFractionDigits:3});
const labels:Record<ReportState,string>={in_progress:'Limpieza en curso',clean_low:'Limpio · nivel bajo',low:'Nivel bajo',clean:'Limpio',reported_control:'Control informado',unknown:'Sin respaldo identificado'};
const get=async ([url]:readonly [string,string,string]):Promise<ManagementFocus>=>{
 const r=await fetch(url,{credentials:'include',cache:'no-store'});
 if(!r.ok)throw Error('No se pudo verificar el corte.');
 return r.json();
};
function ReportedGradeRows({snapshot}:{snapshot:ReportedGradeDay}){
 return <><p className="mt-1 font-medium">{day.format(new Date(snapshot.date+'T12:00:00Z'))}</p>{snapshot.shifts.map(row=><p key={row.shift} className="mt-1 text-sm">Turno {row.shift} · {row.state==='reported'&&row.headGradePct!==null?<><strong>{amount.format(row.headGradePct)}%</strong>{row.balanceIncomplete?' · balance incompleto':''}</>:row.state==='conflict'?'Lecturas en conflicto':'Sin medición atribuible'}</p>)}</>;
}
function CanonicalGradeRows({snapshot}:{snapshot:GradeDay}){
 return <>{snapshot.date&&<p className="mt-1 font-medium">{day.format(new Date(snapshot.date+'T12:00:00Z'))} {snapshot.stale&&<span className="text-sm text-muted-foreground">· Histórico</span>}</p>}{['A','B'].map(shift=>{const row=snapshot.shifts.find(r=>r.shift===shift);return <p key={shift} className="mt-1 text-sm">Turno {shift} · {row?<><strong>{amount.format(row.headGradePct)}%</strong>{row.balanceIncomplete?' · balance incompleto':''}</>: 'Sin medición registrada'}</p>})}{snapshot.ambiguous&&<p className="mt-1 text-xs text-muted-foreground">Hay turnos ambiguos; no se agregaron.</p>}</>;
}
export function ExecutiveFocus({session,agenda,dataSections,periodSummary,financeAllowed=false}:{session:readonly [string,string]|null;agenda?:ReactNode;dataSections?:ReactNode;periodSummary?:ReactNode;financeAllowed?:boolean}){
 const [expanded,setExpanded]=useState(false);
 const [areaFilter,setAreaFilter]=useState<string|null>(null);
 const [priorityFilter,setPriorityFilter]=useState<'all'|'critical'|'priority'>('all');
 const focus=useSWR(session?['/api/gerencia/executive-focus',...session] as const:null,get,{revalidateOnFocus:true,shouldRetryOnError:false});
 const columns=agenda?"grid items-start gap-3 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]":"space-y-3";
 if(!session)return <>{periodSummary}{dataSections}<div id="gerencia-acciones" className="scroll-mt-20">{agenda}</div></>;
 if(focus.isLoading)return <>{periodSummary}<StatePanel tone="loading" title="Consultando datos operacionales"/>{dataSections}<div id="gerencia-acciones" className="scroll-mt-20">{agenda}</div></>;
 if(focus.error||!focus.data)return <>{periodSummary}<StatePanel tone="warning" title="No se pudo verificar el estado operacional" description="No significa que las actividades estén cerradas." actions={<button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={()=>void focus.mutate()}>Reintentar consulta</button>}/>{dataSections}<div id="gerencia-acciones" className="scroll-mt-20">{agenda}</div></>;
 const {environment,metallurgy,budget,operations,generatedAt}=focus.data;
 const actions=executiveActions(focus.data);
 const groups=executiveActionGroups(actions);
 const gaps=executiveSourceGaps(focus.data);
 const tripSummary=operations?.status==='available'?executiveTripPlanSummary(operations.minePlans):null;
 const selectPriority=(priority:'all'|'critical'|'priority')=>{setPriorityFilter(priority);setAreaFilter(null);};
 const selectArea=(area:string)=>{setAreaFilter(area||null);setPriorityFilter('all');};
 const activeArea=groups.some(g=>g.area===areaFilter)?areaFilter:null;
 const urgentCount=actions.filter(a=>a.tone==='urgent').length;
 const criticalCount=actions.filter(a=>a.critical).length;
 const visibleActions=expanded?actions.filter(a=>executiveActionMatches(a,priorityFilter,activeArea)):executiveInitialActions(actions);
 const toggleExpanded=()=>{setExpanded(value=>!value);selectPriority('all');};
 const openReport=(id:string)=>{const element=document.getElementById(id);if(element instanceof HTMLDetailsElement){const outer=element.parentElement?.closest("details");if(outer)outer.open=true;element.open=true;element.scrollIntoView({block:"start",behavior:"instant"});element.querySelector("summary")?.focus({preventScroll:true});}};
 return <>{periodSummary}<section aria-labelledby="executive-focus-title" className="space-y-3">
   <header className="flex flex-wrap items-start justify-between gap-2">
     <div>
     <h2 id="executive-focus-title" className="text-lg font-semibold">Estado operacional</h2>
     </div>
     <p className="text-xs text-muted-foreground">Consulta: {clock.format(new Date(generatedAt))}</p>
   </header>
   {gaps.length>0&&<div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-3 text-sm">
      <div><p className="font-medium">Lectura parcial de fuentes</p><p className="mt-1 text-xs text-muted-foreground">{gaps.join(' · ')}. No implica ausencia de pendientes.</p></div>
      <button type="button" disabled={focus.isValidating} className="min-h-10 rounded-md border bg-card px-3 text-xs font-medium" onClick={()=>void focus.mutate()}>{focus.isValidating?'Consultando…':'Actualizar fuentes'}</button>
   </div>}
   <section aria-label="Cifras operacionales del corte" className="grid overflow-hidden rounded-md border bg-border sm:grid-cols-2 xl:grid-cols-4 gap-px">
     {tripSummary&&<article className="min-w-0 bg-card p-3"><h3 className="text-xs font-medium text-muted-foreground">Viajes programados hoy</h3>
       {tripSummary.named.length?tripSummary.named.map(row=><p key={row.mine} className="mt-1 text-sm font-semibold tabular-nums">{row.mine}: {amount.format(row.trips)}</p>):<p className="mt-1 text-sm font-medium">Sin programación atribuida</p>}
       {tripSummary.unattributed>0&&<p className="mt-1 text-xs text-muted-foreground">{amount.format(tripSummary.unattributed)} informados sin faena · no conciliados</p>}
       <p className="mt-1 text-xs text-muted-foreground">No acredita viajes ejecutados.</p></article>}
     {metallurgy.status==='available'&&metallurgy.grade?.date&&<article className="min-w-0 bg-card p-3"><h3 className="text-xs font-medium text-muted-foreground">Ley cabeza · {day.format(new Date(metallurgy.grade.date+'T12:00:00Z'))}</h3><p className="mt-1 flex flex-wrap gap-x-3 text-sm font-semibold tabular-nums">{['A','B'].map(shift=>{const row=metallurgy.grade?.shifts.find(r=>r.shift===shift);return <span key={shift}>{shift}: {row?amount.format(row.headGradePct)+'%':'Sin dato'}</span>})}</p><p className="mt-1 text-xs text-muted-foreground">Fuente canónica{metallurgy.grade.stale?' · histórica':''}</p></article>}
     {environment.status==='available'&&<article className="min-w-0 bg-card p-3"><h3 className="text-xs font-medium text-muted-foreground">Instalaciones con reporte reciente</h3><p className="mt-1 text-xl font-semibold tabular-nums">{environment.items.filter(row=>row.state!=='unknown'&&!row.stale).length}/{environment.items.length}</p><p className="text-xs text-muted-foreground">Últimas 48 h · no certifica inspección</p></article>}
     {operations?.status==='available'&&operations.dispatch!==null&&<article className="min-w-0 bg-card p-3"><h3 className="text-xs font-medium text-muted-foreground">Camiones solicitados hoy</h3>
       <p className="mt-1 text-xl font-semibold tabular-nums">{operations.dispatch.trucks?amount.format(operations.dispatch.trucks.count):'Sin dato'}</p>
       <p className="text-xs text-muted-foreground">{operations.dispatch.trucks?`Reporte ${clock.format(new Date(operations.dispatch.trucks.reportedAt))} · no acredita carga`:'Sin solicitud identificada hoy'}</p>
       <Link href="/dashboard/produccion/despachos#novedades-despacho" prefetch={false} className="mt-1 inline-flex min-h-9 items-center gap-1 text-xs font-medium underline underline-offset-4">Ver coordinación <ArrowRight aria-hidden="true" className="size-3"/></Link>
     </article>}
   </section>
   {operations?.status==='available'&&operations.equipment!==null&&<section aria-label="Equipos reportados por faena" className="rounded-md border p-3">
     <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-sm font-semibold">Equipos por faena</h3><p className="text-xs text-muted-foreground">Último reporte recibido por mina</p></div>
     <ul className="mt-1 divide-y" aria-label="Estado informado por faena">
       {operations.equipment.map(r=>{const anchor=equipmentReportAnchor(r.mine);return <li key={r.mine} className="grid gap-1 py-2 sm:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)] sm:items-center">
         <div className="min-w-0"><p className="text-sm font-medium">{r.mine}</p><p className="text-xs text-muted-foreground">{r.status==='missing'?'Sin reporte reciente':day.format(new Date(r.date+'T12:00:00Z'))}</p></div>
         {r.status==='reported'?<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
           <span>{r.operational} operativos</span><span>{r.observation} con obs.</span>
           {r.out>0&&anchor?<button type="button" className="min-h-9 rounded-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring" aria-label={'Ver '+r.out+' equipos fuera de servicio · '+r.mine} onClick={()=>openReport(anchor)}>{r.out} fuera de servicio</button>:<span>{r.out} fuera de servicio</span>}
           {r.standby>0&&<span>{r.standby} standby</span>}{r.unknown>0&&<span>{r.unknown} sin estado</span>}
           {r.risks.length>0&&anchor&&<button type="button" className="min-h-9 rounded-sm font-medium text-destructive underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring" onClick={()=>openReport(anchor)} aria-label={'Ver aviso de seguridad · '+r.mine}>Aviso de seguridad</button>}
         </div>:r.status==='ambiguous'&&anchor?<button type="button" className="justify-self-start min-h-9 text-xs font-medium underline" onClick={()=>openReport(anchor)}>Contrastar reporte ambiguo</button>:<p className="text-xs text-muted-foreground">No se presenta un conteo.</p>}
       </li>})}
     </ul>
     {operations.equipment.length===0&&<p className="mt-2 text-xs text-muted-foreground">Sin reportes identificados.</p>}
     <p className="mt-2 text-xs text-muted-foreground">Conteos de filas del reporte, no disponibilidad mecánica actual. No se suman cortes de fechas diferentes.</p>
   </section>}
   <details className="rounded-md border p-3">
   <summary className="cursor-pointer font-medium text-sm">Datos de respaldo operacional</summary>
   <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
    <article className="min-w-0 rounded-md border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-medium">Piscinas, canaletas y relave</h3>
      {environment.status==='available'&&<span className="text-xs text-muted-foreground">Reportes de turno · no certifica inspección</span>}</div>
      {environment.status==='not_enabled'?<p className="mt-3 text-sm text-muted-foreground">Pendiente permiso de lectura de Operaciones y Medio Ambiente.</p>:environment.status==='unavailable'?<p className="mt-3 text-sm text-muted-foreground">Fuente no verificable. No se asume cumplimiento.</p>:
        <><dl className="mt-3 divide-y">
          {environment.items.map(item=><div key={item.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 text-sm">
            <dt className="min-w-0 font-medium">{item.label}</dt><dd className="text-left sm:text-right">
              <span className={item.state==='unknown'||item.state==='in_progress'||item.stale?'font-medium':'text-muted-foreground'}>{labels[item.state]}</span>
              {item.reportedAt&&<span className="block text-xs text-muted-foreground">{item.stale?'Reporte antiguo · ':''}{clock.format(new Date(item.reportedAt))}</span>}
            </dd></div>)}</dl>
          {environment.truncated&&<p className="mt-2 text-xs text-muted-foreground">Muestra acotada. Sin respaldo identificado no implica ausencia de actividad.</p>}
        </>}
    </article>
    <div className="min-w-0 space-y-3">
      <article className="rounded-md border p-4">
        <h3 className="font-medium">Última ley de planta</h3>
        {metallurgy.status==='not_enabled'?<p className="mt-3 text-sm text-muted-foreground">Pendiente permiso de lectura de Operaciones y Química.</p>:metallurgy.status==='unavailable'?<p className="mt-3 text-sm text-muted-foreground">No fue posible verificar ambas fuentes.</p>:<>
          <p className="mt-3 text-xs font-medium text-primary">Última ley cabeza · fuente canónica</p>
          {metallurgy.grade?.date?<><CanonicalGradeRows snapshot={metallurgy.grade}/>
          {metallurgy.grade.previousComplete&&<div className="mt-2 text-muted-foreground"><p className="text-xs">Último día con ambos turnos registrados</p><CanonicalGradeRows snapshot={metallurgy.grade.previousComplete}/></div>}</>:<p className="mt-1 text-sm">{metallurgy.grade===null?'Fuente canónica no verificable.':'Sin ley registrada.'}</p>}
          {metallurgy.reportedGrades?.latest&&(!metallurgy.grade?.date||metallurgy.reportedGrades.latest.date>metallurgy.grade.date)&&<>
            <p className="mt-3 border-t pt-3 text-xs font-medium">Reporte posterior aún no incorporado</p>
            <ReportedGradeRows snapshot={metallurgy.reportedGrades.latest}/>
            <Link href="/dashboard/produccion/quimica" prefetch={false} className="mt-2 inline-block text-xs underline underline-offset-4">Consultar respaldo de Química</Link>
          </>}
          <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">Último respaldo recibido por chat</p>
          <p className="mt-1 text-sm font-medium">{metallurgy.report?clock.format(new Date(metallurgy.report.receivedAt)):metallurgy.reportSource==='unavailable'?'Fuente de chat no verificable':'No identificado en el período'}</p>
          {metallurgy.report&&<p className="mt-1 text-xs text-muted-foreground">{metallurgy.report.reviewReady?'Imagen respaldada · lectura disponible':metallurgy.report.backupStored?'Imagen respaldada · sin lectura disponible':'Mensaje recibido · respaldo no comprobado'}</p>}
          <Link href="/dashboard/produccion/planta-metalurgia" prefetch={false} className="mt-3 inline-block text-sm font-medium underline underline-offset-4">Abrir Planta y Metalurgia</Link>
        </>}
      </article>

    </div>
   </div>
   {operations?.status==='available'&&<article className="rounded-md border p-4">
     <div className="flex flex-wrap justify-between gap-2"><h3 className="font-medium">Novedades operacionales</h3><span className="text-xs text-muted-foreground">Informes de correo y WhatsApp</span></div>
     <div className="mt-3 grid gap-4 sm:grid-cols-2">
       <div><p className="text-xs font-medium text-primary">Viajes de mina programados hoy</p>
         {operations.minePlans?.length?operations.minePlans.map((p,i)=><p key={i} className="mt-1 text-sm">{p.mine??'Faena no indicada'} · <strong>{p.trips}</strong> viajes previstos <span className="text-xs text-muted-foreground">({clock.format(new Date(p.reportedAt))})</span></p>):<p className="mt-1 text-sm text-muted-foreground">{operations.minePlans===null?'Fuente no disponible':'Sin programación identificada hoy'}</p>}
         <p className="mt-1 text-xs text-muted-foreground">No son viajes ejecutados ni tonelaje recibido.</p>
         <Link href="/dashboard/produccion/minas" prefetch={false} className="mt-2 inline-block text-xs underline underline-offset-4">Abrir Minas</Link>
       </div>
       <div><p className="text-xs font-medium text-primary">Despacho de concentrado</p>
         {operations.dispatch?.trucks&&<p className="mt-1 text-sm"><strong>{operations.dispatch.trucks.count}</strong> camiones solicitados para hoy · no confirma carga.</p>}
         {operations.dispatch?.qualityRequest&&<p className="mt-1 text-sm font-medium">Solicitan leyes y humedad{operations.dispatch.qualityRequest.reference?' del '+operations.dispatch.qualityRequest.reference:''}. <span className="text-xs text-muted-foreground">{clock.format(new Date(operations.dispatch.qualityRequest.reportedAt))}</span></p>}
         {!operations.dispatch?.trucks&&!operations.dispatch?.qualityRequest&&<p className="mt-1 text-sm text-muted-foreground">{operations.dispatch===null?'Fuente no disponible':'Sin solicitud identificada al corte'}</p>}
         <Link href="/dashboard/produccion/despachos" prefetch={false} className="mt-2 inline-block text-xs underline underline-offset-4">Abrir Despachos</Link>
       </div>
     </div>
     <div className="mt-4 border-t pt-3"><p className="text-xs font-medium text-primary">Último reporte de equipos por faena</p>
       {operations.equipment?<ul className="mt-2 grid gap-2 sm:grid-cols-2">{operations.equipment.map(r=><li key={r.mine} className="rounded-md border p-2 text-xs">
         <details id={equipmentReportAnchor(r.mine)??undefined} className="scroll-mt-20">
           <summary className="cursor-pointer rounded-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">{r.mine}{r.status==='reported'?<span className="ml-2 font-normal text-muted-foreground">{day.format(new Date(r.date+'T12:00:00Z'))} · {r.out} fuera de servicio</span>:null}</summary>
           {r.status==='reported'?<div className="mt-2 space-y-2">
             <p>{r.operational} operativos · {r.observation} con observaciones · {r.out} fuera de servicio{r.standby?' · '+r.standby+' standby':''}{r.unknown?' · '+r.unknown+' sin estado':''}</p>
             {r.versions>1&&<p className="text-muted-foreground">{r.versions} versiones del mismo día · última recibida</p>}
             {r.attentionRows?.length>0?<ul className="divide-y rounded-md border px-2">{r.attentionRows.map(row=><li key={String(row.sheet)+':'+row.row} className="py-2"><p className="font-medium">{row.state}</p><p className="text-muted-foreground">{row.sheet??'Hoja informada'} · fila {row.row}</p>{row.risks.length>0&&<p>{row.risks.join(' · ')}</p>}</li>)}</ul>:null}
             {r.risks.length>0&&<p>Avisos reportados: {r.risks.join(' · ')}</p>}
             {r.out>0||r.risks.length>0?<p className="text-muted-foreground">Siguiente acción: contrastar las filas del reporte de {r.mine} del {r.date} con el responsable y confirmar el estado vigente antes de considerarlos resueltos.</p>:null}
           </div>:<p className="mt-2 text-muted-foreground">{r.status==='ambiguous'?'Versiones o filas ambiguas: contrastar el original con fecha '+r.date+'.':'Sin reporte reciente disponible'}</p>}
         </details>
       </li>)}</ul>:<p className="mt-1 text-sm text-muted-foreground">Fuente de correo no disponible.</p>}
       <p className="mt-2 text-xs text-muted-foreground">Conteo de filas del último archivo recibido, no del resumen de Excel; no disponibilidad mecánica calculada ni cambios de estado del activo.</p>
     </div>
   </article>}
   </details>
   <GerenciaCostControl session={session} budget={budget} financeAllowed={financeAllowed}/>
   {dataSections}
   <div id="gerencia-acciones" className="scroll-mt-20 space-y-2 border-t pt-3">
   <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-semibold">Acciones y decisiones</h2>{agenda&&<Link href="#gerencia-intervencion" prefetch={false} className="inline-flex min-h-10 items-center text-xs font-medium underline underline-offset-4">Ir a mi agenda</Link>}</div>
   <div className={columns}>
   <section aria-label="Acciones prioritarias" className="rounded-md border p-3">
     <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Qué requiere atención</h3><span className="text-xs text-muted-foreground">{actions.length} acciones identificadas</span></div>
     {actions.length>0&&<div className="mt-2 flex flex-wrap items-center justify-between gap-2">
       <p className="text-xs text-muted-foreground" aria-live="polite">Mostrando {visibleActions.length} de {actions.length}{criticalCount>0&&<> · <strong className="text-destructive">{criticalCount} críticas en total</strong></>}</p>
       <button type="button" aria-expanded={expanded} aria-controls="gerencia-lista-acciones" onClick={toggleExpanded} className="min-h-11 rounded-md border px-3 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">{expanded?'Ver resumen':actions.length>visibleActions.length?'Ver todas ('+actions.length+')':'Ver filtros'}</button>
     </div>}
     {expanded&&actions.length>0&&<div className="mt-2 space-y-2">
       <div className="flex flex-wrap gap-2" aria-label="Filtrar acciones por impacto">
         <button type="button" aria-pressed={priorityFilter==='all'&&!activeArea} onClick={()=>selectPriority('all')} className={'min-h-10 rounded-md border px-3 text-xs font-medium '+(priorityFilter==='all'&&!activeArea?'bg-muted':'')}>Todas · {actions.length}</button>
         <button type="button" aria-pressed={priorityFilter==='priority'} onClick={()=>selectPriority('priority')} className={'min-h-10 rounded-md border px-3 text-xs font-medium '+(priorityFilter==='priority'?'bg-muted':'')}>Prioritarias · {urgentCount}</button>
         {criticalCount>0&&<button type="button" aria-pressed={priorityFilter==='critical'} onClick={()=>selectPriority('critical')} className={'min-h-10 rounded-md border px-3 text-xs font-medium text-destructive '+(priorityFilter==='critical'?'bg-muted':'')}>Críticas · {criticalCount}</button>}
       </div>
       <label className="flex flex-wrap items-center gap-2 text-xs font-medium">Área de seguimiento
         <select aria-label="Filtrar por área de atención" value={activeArea??''} onChange={event=>selectArea(event.target.value)} className="min-h-10 max-w-full rounded-md border bg-background px-2 text-xs">
           <option value="">Todas las áreas</option>
           {groups.map(g=><option key={g.area} value={g.area}>{g.area} · {g.total}{g.critical>0?` (${g.critical} crít.)`:g.urgent>0?` (${g.urgent} prior.)`:''}</option>)}
         </select>
       </label>

     </div>}
     <p className="mt-2 text-xs text-muted-foreground">Alertas de fuente, no asignaciones personales. El cierre se verifica en el origen.</p>
     <div id="gerencia-lista-acciones">{visibleActions.length?<ul className="mt-2 divide-y">{visibleActions.map(action=><li key={action.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
       <div className="min-w-0"><div className={'flex items-start gap-2 text-sm font-medium '+(action.critical?'text-destructive':'text-foreground')}>{action.critical&&<AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0"/>}<span>{action.title}</span></div><p className="mt-1 text-xs font-medium">{action.area} · {action.impact}{action.critical?' · Verificación crítica':''}</p><p className="mt-1 break-words text-xs text-muted-foreground">{action.detail}</p>
       <p className="mt-2 text-xs text-muted-foreground">Responsable y plazo: no acreditados en la fuente.</p>
       <details className="mt-1 text-xs"><summary className="min-h-9 cursor-pointer font-medium">{executiveFollowUp(action).state} · evidencia de cierre</summary><p className="break-words text-muted-foreground">Sin cierre acreditado. Requiere: {executiveFollowUp(action).requiredEvidence}</p></details></div>
       {action.report?<button type="button" aria-label={action.cta+' · '+action.title} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md border bg-card px-3 py-2 text-left text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" onClick={()=>openReport(action.report!)}>{action.cta}<ArrowRight aria-hidden="true" className="size-4"/></button>:<Link href={action.href} aria-label={action.cta+' · '+action.title} prefetch={false} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md border bg-card px-3 py-2 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">{action.cta}<ArrowRight aria-hidden="true" className="size-4"/></Link>}
     </li>)}</ul>:<p className="mt-2 text-sm text-muted-foreground">{actions.length?'Sin acciones para estos filtros.':'Sin acciones identificadas en las fuentes disponibles; no acredita que todo esté resuelto.'}</p>}</div>
   </section>
   {agenda}
   </div>
   </div>
 </section></>;
}
