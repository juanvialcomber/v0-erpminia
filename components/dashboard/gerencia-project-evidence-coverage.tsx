'use client';

import Link from 'next/link';
import {ArrowRight,Briefcase} from 'lucide-react';
import {projectChileDate,projectEvidenceFocusHref} from '@/lib/project-control/progress-evidence.mjs';
import useSWR from 'swr';
import {GERENCIA_PROJECT_COVERAGE_URL,readGerenciaProjectCoverage} from '@/lib/project-control/gerencia-evidence-coverage.mjs';

const number=new Intl.NumberFormat('es-CL');
const date=new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const clock=new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',timeStyle:'short'});
const tone={documented:'bg-secondary/80',reference:'bg-muted-foreground/50',review:'bg-primary/80',missing:'bg-muted-foreground/25'};
const read=async ([url]:readonly [string,string,string])=>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  if(response.status===403)return {status:'not_enabled' as const};
  if(!response.ok)throw new Error('No se verificó la cobertura');
  return {status:'ready' as const,payload:await response.json()};
};

export function GerenciaProjectEvidenceCoverage({session,canOpen=false}:{session:readonly [string,string]|null;canOpen?:boolean}) {
  const {data,error,isLoading,mutate,isValidating}=useSWR(session?[GERENCIA_PROJECT_COVERAGE_URL,...session] as const:null,read,
    {revalidateOnFocus:true,refreshInterval:120_000,shouldRetryOnError:false});
  if(!error&&data?.status==='not_enabled')return null;
  const snapshot=!error&&data?.status==='ready'?readGerenciaProjectCoverage(data.payload,Date.now()):null;
  return <section aria-labelledby="gerencia-project-coverage" className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 id="gerencia-project-coverage" className="flex items-center gap-2 font-heading text-lg font-light">
          <Briefcase aria-hidden="true" className="size-4 text-primary"/> Proyectos · respaldo del avance
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">Cobertura de la última observación por proyecto, no porcentaje de avance de la cartera.</p>
      </div>
      {snapshot&&<p className="text-xs text-muted-foreground">Corte: {date.format(new Date(snapshot.cut+'T12:00:00Z'))} · {clock.format(new Date(snapshot.generatedAt))} (Chile)</p>}
    </header>
    {!snapshot?<div><p role="status" className="text-sm text-muted-foreground">
      {isLoading?'Consultando cobertura…':!error&&data?.status==='not_enabled'?'El resumen de Proyectos no está habilitado para tu cuenta.':'No se pudo verificar la cobertura de Proyectos.'}
    </p>{!isLoading&&(error||data?.status!=='not_enabled')&&<button type="button" disabled={isValidating} onClick={()=>void mutate()} className="mt-2 min-h-10 rounded-md border px-3 text-xs font-medium">Actualizar cobertura</button>}</div>:<>
      <p className="text-sm"><strong className="text-2xl font-semibold tabular-nums">{number.format(snapshot.total)}</strong> {snapshot.total===1?'proyecto en el corte':'proyectos en el corte'}</p>
      {snapshot.total>0&&<div aria-hidden="true" className="flex h-2.5 gap-px overflow-hidden rounded-sm bg-muted">
        {snapshot.entries.filter(row=>row.count>0).map(row=><span key={row.key} className={tone[row.key]} style={{flexBasis:0,flexGrow:row.count}}/>)}
      </div>}
      <dl className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2">
        {snapshot.entries.map(row=>{const href=row.count>0?projectEvidenceFocusHref(snapshot.cut,row.key,canOpen,projectChileDate()):null;return <div key={row.key} className="flex min-w-0 items-start justify-between gap-3 bg-card p-3">
          <dt className="text-sm font-medium">{row.label}
            {row.count>0&&<span className="mt-1 block text-xs font-normal text-muted-foreground">{row.action}</span>}
            {href&&<Link href={href} prefetch={false} aria-label={'Ver proyectos visibles: '+row.label} className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs font-medium underline underline-offset-4">Ver proyectos visibles <ArrowRight aria-hidden="true" className="size-3"/></Link>}
          </dt>
          <dd className="shrink-0 text-sm font-medium tabular-nums">{number.format(row.count)}</dd>
        </div>})}
      </dl>
      {!canOpen&&snapshot.total>0&&<p className="text-xs text-muted-foreground">Tu cuenta tiene acceso al resumen, no al expediente. <Link href="/dashboard/gerencia/perfil" className="underline underline-offset-4">Consultar perfil y accesos</Link></p>}
      {canOpen&&<p className="text-xs text-muted-foreground">El detalle muestra los proyectos autorizados de tu cartera, no necesariamente todo el total de Gerencia.</p>}
      <p className="text-xs text-muted-foreground">Un respaldo coincidente no certifica el avance. Los expedientes siguen en Ingeniería y Finanzas.</p>
    </>}
  </section>;
}
