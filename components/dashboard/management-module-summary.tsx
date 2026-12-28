'use client';

import Link from 'next/link';
import useSWR from 'swr';
import {ArrowRight,Briefcase,Boxes,CircleDollarSign,FileCheck,FlaskConical,Mountain,ShoppingCart,Sprout,Wrench} from 'lucide-react';
import type {ManagementModule} from '@/lib/dashboard/general-management.mjs';
import {dashboardDestinations,managementMetricUrls,readManagementMetric,type ManagementMetricKey,type ManagementModuleMetric} from '@/lib/dashboard/management-module-metrics.mjs';

const icons = {finance:CircleDollarSign,procurement:ShoppingCart,projects:Briefcase,warehouse:Boxes,
  maintenance:Wrench,mining:Mountain,chemistry:FlaskConical,environment:Sprout,legal:FileCheck};
const number = new Intl.NumberFormat('es-CL');
const time = new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'});
const fetchSummary = async ([url]:readonly [string,string,string]):Promise<unknown> => {
  const response = await fetch(url,{credentials:'include',cache:'no-store'});
  if (!response.ok) throw new Error('Resumen no disponible');
  return response.json();
};
type Session = readonly [string,string]|null;
const chartColors = {attention:'bg-primary/80',neutral:'bg-muted-foreground/55',progress:'bg-secondary/80'};

function VolumeBreakdown({metric,destination}:{metric:ManagementModuleMetric;destination:string}) {
  return <>
    {metric.total>0&&<div aria-hidden="true" className="flex h-2.5 gap-px overflow-hidden rounded-sm bg-muted">
      {metric.detail.filter(item=>item.count>0).map(item=><span key={item.label}
        className={chartColors[item.tone]} style={{flexGrow:item.count,flexBasis:0}}/>)}
    </div>}
    <dl className="space-y-1.5 text-sm">
      {metric.detail.map(item=><div className="flex items-center justify-between gap-3" key={item.label}>
        <dt className="flex min-w-0 items-center gap-2 text-muted-foreground"><span aria-hidden="true"
          className={'size-2 shrink-0 rounded-sm '+chartColors[item.tone]}/>
          {item.href||item.tone==='attention'&&item.count>0?<Link href={item.href??destination} prefetch={false} className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{item.label}</Link>:item.label}</dt>
        <dd className="shrink-0 font-medium tabular-nums">{number.format(item.count)}</dd>
      </div>)}
    </dl>
  </>;
}

function ModuleSummaryTile({module,session}:{module:ManagementModule & {key:ManagementMetricKey};session:Session}) {
  const Icon = icons[module.key as keyof typeof icons] ?? Briefcase;
  const key = session ? [managementMetricUrls[module.key],...session] as const : null;
  const {data,error,isLoading} = useSWR(key,fetchSummary,{revalidateOnFocus:true,refreshInterval:120_000,shouldRetryOnError:false});
  const metric = !error?readManagementMetric(module.key,data,Date.now()):null;
  const destination=dashboardDestinations[module.key]??module.href;
  const attention=metric?.detail.filter(item=>item.tone==='attention'&&item.count>0)??[];
  return <li className="min-w-0 bg-card p-3 sm:p-4">
    <h3 className="text-sm font-medium">
      <Link href={destination} prefetch={false} aria-label={'Abrir '+module.label} className="flex min-h-11 items-center gap-2 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-primary"/><span className="min-w-0 flex-1 break-words">{module.label}</span>
        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground"/>
      </Link>
    </h3>
    <div className="mt-2 space-y-1">
      {metric?<><p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <strong className="text-xl font-semibold tabular-nums">{number.format(metric.total)}</strong> {metric.label}
      </p>
      {attention.map(item=><Link key={item.label} href={item.href??destination} prefetch={false} className="flex min-h-9 items-center gap-2 text-xs font-medium underline underline-offset-4">{number.format(item.count)} {item.label} <ArrowRight aria-hidden="true" className="size-3"/></Link>)}
      {metric&&<time dateTime={new Date(metric.checked).toISOString()} className="block text-xs text-muted-foreground">Consulta: {time.format(metric.checked)}</time>}
      <details className="pt-1"><summary className="cursor-pointer text-xs text-muted-foreground">Desglose y alcance</summary><div className="mt-2 space-y-2"><VolumeBreakdown metric={metric} destination={destination}/><p className="text-xs text-muted-foreground">{metric.context}</p></div></details></>
      : <p role="status" className="text-xs text-muted-foreground">{isLoading?'Consultando…':'No se pudo verificar el resumen.'}</p>}
    </div>
  </li>;
}

export function ManagementModuleSummary({modules,session}:{modules:ManagementModule[];session:Session}) {
  const hasDashboard = (item:ManagementModule):item is ManagementModule & {key:ManagementMetricKey} =>
    Object.hasOwn(managementMetricUrls,item.key) && (item.key!=='legal'||item.href==='/dashboard/legal');
  const leading = modules.filter(hasDashboard);
  const other = modules.filter(item=>!hasDashboard(item));
  return <section aria-labelledby="gerencia-modulos" className="space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="gerencia-modulos" className="font-heading text-xl font-light">Áreas de trabajo</h2>
      <p className="text-xs text-muted-foreground">{modules.length?modules.length+' áreas habilitadas':'Sin áreas habilitadas'}</p>
    </div>
    {modules.length===0&&<p className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Tu cuenta aún no tiene módulos habilitados para esta vista.</p>}
    {leading.length>0&&<ul aria-label="Resúmenes operativos" className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2 lg:grid-cols-3">{leading.map(module=><ModuleSummaryTile key={module.key} module={module} session={session}/>)}</ul>}
    {other.length>0&&<div className="space-y-2">{leading.length>0&&<h3 className="text-sm font-medium">Otras áreas</h3>}<ul aria-label="Accesos directos" className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2 lg:grid-cols-3">{other.map(module=>{
      const Icon = icons[module.key as keyof typeof icons] ?? Briefcase;
      return <li key={module.key} className="min-w-0">
        <Link href={module.href} prefetch={false} aria-label={'Abrir '+module.label} className="flex min-h-14 items-center gap-3 bg-card px-3 py-2 outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <Icon aria-hidden="true" className="size-4 shrink-0 text-primary"/>
          <span className="min-w-0 flex-1"><span className="block text-sm font-medium break-words">{module.label}</span><span className="block text-xs text-muted-foreground break-words">{module.detail}</span></span>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground"/>
        </Link>
      </li>;
    })}</ul></div>}
  </section>;
}
