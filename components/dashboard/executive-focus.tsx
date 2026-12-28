'use client';
import Link from 'next/link';
import useSWR from 'swr';
import {StatePanel} from '@/components/ui/state-panel';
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
 return <>{snapshot.date&&<p className="mt-1 font-medium">{day.format(new Date(snapshot.date+'T12:00:00Z'))} {snapshot.stale&&<span className="text-sm text-muted-foreground">· Histórico</span>}</p>}{['A','B'].map(shift=>{const row=snapshot.shifts.find(r=>r.shift===shift);return <p key={shift} className="mt-1 text-sm">Turno {shift} · {row?<><strong>{amount.format(row.headGradePct)}%</strong>{row.balanceIncomplete?' · balance incompleto':''}</>: 'Sin medición registrada'}</p>})}{snapshot.ambiguous&&<p className="mt-1 text-xs text-destructive">Hay turnos ambiguos; no se agregaron.</p>}</>;
}
export function ExecutiveFocus({session}:{session:readonly [string,string]|null}){
 const focus=useSWR(session?['/api/gerencia/executive-focus',...session] as const:null,get,{revalidateOnFocus:true,shouldRetryOnError:false});
 if(!session)return null;
 if(focus.isLoading)return <StatePanel tone="loading" title="Consultando prioridades de Gerencia"/>;
 if(focus.error||!focus.data)return <StatePanel tone="error" title="No se pudo verificar el estado operacional" description="No significa que las actividades estén cerradas."/>;
 const {environment,metallurgy,budget,operations,generatedAt}=focus.data;
 return <section aria-labelledby="executive-focus-title" className="space-y-3 rounded-lg border bg-card p-4 sm:p-5">
   <header className="flex flex-wrap items-start justify-between gap-2">
     <div><p className="text-xs font-medium text-primary">Prioridades · Evidencia operacional</p>
     <h2 id="executive-focus-title" className="mt-1 text-lg font-semibold">Qué necesita atención hoy</h2>
     <p className="mt-1 text-sm text-muted-foreground">Estado de instalaciones, última ley y presupuesto. Separados por origen y fecha.</p></div>
     <p className="text-xs text-muted-foreground">Consulta: {clock.format(new Date(generatedAt))}</p>
   </header>
   <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
    <article className="min-w-0 rounded-md border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-medium">Piscinas, canaletas y relave</h3>
      {environment.status==='available'&&<span className="text-xs text-muted-foreground">Reportes de turno · no certifica inspección</span>}</div>
      {environment.status==='not_enabled'?<p className="mt-3 text-sm text-muted-foreground">Pendiente permiso de lectura de Operaciones y Medio Ambiente.</p>:environment.status==='unavailable'?<p className="mt-3 text-sm text-muted-foreground">Fuente no verificable. No se asume cumplimiento.</p>:
        <><dl className="mt-3 divide-y">
          {environment.items.map(item=><div key={item.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 text-sm">
            <dt className="min-w-0 font-medium">{item.label}</dt><dd className="text-left sm:text-right">
              <span className={item.state==='unknown'||item.state==='in_progress'||item.stale?'font-medium text-destructive':'text-muted-foreground'}>{labels[item.state]}</span>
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
      <article className="rounded-md border p-4">
        <h3 className="font-medium">Presupuesto 2027</h3>
        {budget.status==='available'?<><p className="mt-2 text-sm text-muted-foreground">Acceso de lectura registrado. Consulta el presupuesto vigente, su fuente y estado en el módulo.</p><Link href="/dashboard/presupuestos-2027" prefetch={false} className="mt-3 inline-block text-sm font-medium underline underline-offset-4">Abrir presupuesto</Link></>:<p className="mt-2 text-sm text-muted-foreground">{budget.status==='not_enabled'?'Acceso de lectura pendiente.':'Acceso no verificable.'}</p>}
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
         {operations.dispatch?.qualityRequest&&<p className="mt-1 text-sm font-medium text-destructive">Solicitan leyes y humedad{operations.dispatch.qualityRequest.reference?' del '+operations.dispatch.qualityRequest.reference:''}. <span className="text-xs text-muted-foreground">{clock.format(new Date(operations.dispatch.qualityRequest.reportedAt))}</span></p>}
         {!operations.dispatch?.trucks&&!operations.dispatch?.qualityRequest&&<p className="mt-1 text-sm text-muted-foreground">{operations.dispatch===null?'Fuente no disponible':'Sin solicitud identificada al corte'}</p>}
         <Link href="/dashboard/produccion/despachos" prefetch={false} className="mt-2 inline-block text-xs underline underline-offset-4">Abrir Despachos</Link>
       </div>
     </div>
     <div className="mt-4 border-t pt-3"><p className="text-xs font-medium text-primary">Último reporte de equipos por faena</p>
       {operations.equipment?<ul className="mt-2 grid gap-2 sm:grid-cols-2">{operations.equipment.map(r=><li key={r.mine} className="rounded-md border p-2 text-xs"><span className="font-medium">{r.mine}</span>{r.status==='reported'?<><span className="ml-2 text-muted-foreground">{day.format(new Date(r.date+'T12:00:00Z'))}</span><p className="mt-1">{r.operational} operativos · {r.observation} con observaciones · <strong className={r.out?'text-destructive':''}>{r.out} fuera de servicio</strong>{r.standby?' · '+r.standby+' standby':''}{r.unknown?' · '+r.unknown+' sin estado':''}</p>{r.versions>1&&<p className="mt-1 text-muted-foreground">{r.versions} versiones del mismo día · última recibida</p>}{r.risks.length>0&&<p className="mt-1 font-medium text-destructive">Avisos del reporte: {r.risks.join(' · ')}</p>}</>:<p className="mt-1 text-muted-foreground">{r.status==='ambiguous'?'Versiones o filas ambiguas':'Sin reporte reciente disponible'}</p>}</li>)}</ul>:<p className="mt-1 text-sm text-muted-foreground">Fuente de correo no disponible.</p>}
       <p className="mt-2 text-xs text-muted-foreground">Conteo de filas del último archivo recibido, no del resumen de Excel; no disponibilidad mecánica calculada ni cambios de estado del activo.</p>
     </div>
   </article>}
 </section>;
}
