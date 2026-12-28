'use client';
import Link from 'next/link';
import useSWR from 'swr';
import {StatePanel} from '@/components/ui/state-panel';
import type {ManagementFocus,ReportState,ReportedGradeDay} from '@/lib/gerencia/executive-focus.mjs';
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
export function ExecutiveFocus({session}:{session:readonly [string,string]|null}){
 const focus=useSWR(session?['/api/gerencia/executive-focus',...session] as const:null,get,{revalidateOnFocus:true,shouldRetryOnError:false});
 if(!session)return null;
 if(focus.isLoading)return <StatePanel tone="loading" title="Consultando prioridades de Gerencia"/>;
 if(focus.error||!focus.data)return <StatePanel tone="error" title="No se pudo verificar el estado operacional" description="No significa que las actividades estén cerradas."/>;
 const {environment,metallurgy,budget,generatedAt}=focus.data;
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
          <p className="mt-3 text-xs font-medium text-primary">Última ley cabeza reportada · pendiente de validación</p>
          {metallurgy.reportedGrades?.latest?<>
            <ReportedGradeRows snapshot={metallurgy.reportedGrades.latest}/>
            {metallurgy.reportedGrades.previousComplete&&<div className="mt-2 text-muted-foreground"><p className="text-xs">Último día con ambas lecturas reportadas</p><ReportedGradeRows snapshot={metallurgy.reportedGrades.previousComplete}/></div>}
            <p className="mt-2 text-xs text-muted-foreground">Lectura del respaldo de Planta. No equivale a ensayo ni cierre oficial.</p>
            <Link href="/dashboard/produccion/quimica" prefetch={false} className="mt-2 inline-block text-xs underline underline-offset-4">Revisar evidencia de Química</Link>
          </>:<p className="mt-1 text-sm text-muted-foreground">Sin lectura reciente con fecha y turno comprobables en los tres últimos respaldos.</p>}
          <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">Último resultado de ley validado en base canónica</p>
          {metallurgy.grade?.date?<><p className="mt-1 font-medium">{day.format(new Date(metallurgy.grade.date+'T12:00:00Z'))} {metallurgy.grade.stale&&<span className="text-sm text-destructive">· Histórico, no corresponde al turno actual</span>}</p>
          {metallurgy.grade.shifts.map(row=><p key={row.shift} className="mt-1 text-sm">Turno {row.shift} · ley cabeza <strong>{amount.format(row.headGradePct)}%</strong></p>)}
          {metallurgy.grade.ambiguous&&<p className="mt-1 text-xs text-destructive">Hay turnos ambiguos; no se agregaron.</p>}</>:<p className="mt-1 text-sm">{metallurgy.grade===null?'Fuente canónica no verificable.':'Sin ley validada verificable.'}</p>}
          <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">Último respaldo recibido por chat</p>
          <p className="mt-1 text-sm font-medium">{metallurgy.report?clock.format(new Date(metallurgy.report.receivedAt)):metallurgy.reportSource==='unavailable'?'Fuente de chat no verificable':'No identificado en el período'}</p>
          {metallurgy.report&&<p className="mt-1 text-xs text-muted-foreground">{metallurgy.report.reviewReady?'Imagen respaldada · extracción en revisión':metallurgy.report.backupStored?'Imagen respaldada · revisión pendiente':'Mensaje recibido · respaldo no comprobado'}. No equivale a ley oficial.</p>}
          <Link href="/dashboard/produccion/planta-metalurgia" prefetch={false} className="mt-3 inline-block text-sm font-medium underline underline-offset-4">Abrir Planta y Metalurgia</Link>
        </>}
      </article>
      <article className="rounded-md border p-4">
        <h3 className="font-medium">Presupuesto 2027</h3>
        {budget.status==='available'?<><p className="mt-2 text-sm text-muted-foreground">Acceso de lectura registrado. Consulta el presupuesto vigente, su fuente y estado en el módulo.</p><Link href="/dashboard/presupuestos-2027" prefetch={false} className="mt-3 inline-block text-sm font-medium underline underline-offset-4">Abrir presupuesto</Link></>:<p className="mt-2 text-sm text-muted-foreground">{budget.status==='not_enabled'?'Acceso de lectura pendiente.':'Acceso no verificable.'}</p>}
      </article>
    </div>
   </div>
 </section>;
}
