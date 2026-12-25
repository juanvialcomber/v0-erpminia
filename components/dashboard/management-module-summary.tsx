'use client';

import Link from 'next/link';
import useSWR from 'swr';
import {ArrowRight,Briefcase,Boxes,CircleDollarSign,FileCheck,Mountain,ShoppingCart,Wrench} from 'lucide-react';
import type {ManagementModule} from '@/lib/dashboard/general-management.mjs';
import {dashboardDestinations,managementMetricUrls,readManagementMetric,type ManagementMetricKey,type ManagementModuleMetric} from '@/lib/dashboard/management-module-metrics.mjs';

const icons = {finance:CircleDollarSign,procurement:ShoppingCart,projects:Briefcase,warehouse:Boxes,
  maintenance:Wrench,mining:Mountain,legal:FileCheck};
const number = new Intl.NumberFormat('es-CL');
const time = new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'});
const fetchSummary = async ([url]:readonly [string,string,string]):Promise<unknown> => {
  const response = await fetch(url,{credentials:'include',cache:'no-store'});
  if (!response.ok) throw new Error('Resumen no disponible');
  return response.json();
};
type Session = readonly [string,string]|null;
const chartColors = {attention:'bg-amber-600/85 dark:bg-amber-300/80',
  neutral:'bg-slate-500/75 dark:bg-slate-400/65',progress:'bg-emerald-700/80 dark:bg-emerald-300/70'};

function VolumeBreakdown({metric}:{metric:ManagementModuleMetric}) {
  return <>
    {metric.total>0&&<div aria-hidden="true" className="flex h-2.5 gap-px overflow-hidden rounded-sm bg-muted">
      {metric.detail.filter(item=>item.count>0).map(item=><span key={item.label}
        className={chartColors[item.tone]} style={{flexGrow:item.count,flexBasis:0}}/>)}
    </div>}
    <dl className="space-y-1.5 text-sm">
      {metric.detail.map(item=><div className="flex items-center justify-between gap-3" key={item.label}>
        <dt className="flex min-w-0 items-center gap-2 text-muted-foreground"><span aria-hidden="true"
          className={'size-2 shrink-0 rounded-sm '+chartColors[item.tone]}/>
          {item.href?<Link href={item.href} prefetch={false} className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{item.label}</Link>:item.label}</dt>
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
  return <li className="flex min-h-64 min-w-0 flex-col rounded-lg bg-muted/55 p-4 sm:p-5">
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-heading text-lg font-light">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-primary"/>{module.label}
      </h3>
      {metric&&<time dateTime={new Date(metric.checked).toISOString()} className="text-right text-xs text-muted-foreground">
        {time.format(metric.checked)}
      </time>}
    </div>
    <div className="mt-3 grow space-y-3">
      {metric?<><p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <strong className="text-3xl font-semibold tabular-nums">{number.format(metric.total)}</strong> {metric.label}
      </p>
      <VolumeBreakdown metric={metric}/>
      <p className="text-xs leading-relaxed text-muted-foreground">{metric.context}</p></>
      : <p role="status" className="text-sm text-muted-foreground">{isLoading?'Consultando el módulo…':'No se pudo verificar el resumen. Consulta el detalle en el módulo.'}</p>}
    </div>
    <Link href={dashboardDestinations[module.key]??module.href} prefetch={false} aria-label={'Abrir '+module.label} className="mt-2 inline-flex min-h-11 items-center gap-2 self-start rounded-sm text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      Ver detalle <ArrowRight className="size-4" aria-hidden="true"/>
    </Link>
  </li>;
}

export function ManagementModuleSummary({modules,session}:{modules:ManagementModule[];session:Session}) {
  const hasDashboard = (item:ManagementModule):item is ManagementModule & {key:ManagementMetricKey} =>
    Object.hasOwn(managementMetricUrls,item.key) && (item.key!=='legal'||item.href==='/dashboard/legal');
  const leading = modules.filter(hasDashboard);
  const other = modules.filter(item=>!hasDashboard(item));
  return <section aria-labelledby="gerencia-modulos" className="space-y-4">
    <div>
      <h2 id="gerencia-modulos" className="font-heading text-xl font-light">Dashboards de MOTIL</h2>
      <p className="mt-1 text-sm text-muted-foreground">Estado actual por módulo. Los cortes se muestran en hora de Chile.</p>
    </div>
    {modules.length===0&&<p className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Tu cuenta aún no tiene módulos habilitados para esta vista.</p>}
    {leading.length>0&&<ul aria-label="Resúmenes operativos" className="grid gap-3 md:grid-cols-2">{leading.map(module=><ModuleSummaryTile key={module.key} module={module} session={session}/>)}</ul>}
    {other.length>0&&<div className="space-y-2"><h3 className="text-sm font-medium">Más módulos</h3><ul aria-label="Accesos directos" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{other.map(module=>{
      const Icon = icons[module.key as keyof typeof icons] ?? Briefcase;
      return <li key={module.key} className="min-w-0">
        <Link href={module.href} prefetch={false} aria-label={'Abrir '+module.label} className="flex h-full min-h-16 items-center gap-3 rounded-lg bg-muted/40 px-3 py-3 text-sm outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring">
          <Icon aria-hidden="true" className="size-4 shrink-0 text-primary"/>
          <span className="min-w-0 grow"><span className="block font-medium">{module.label}</span><span className="mt-1 block text-xs text-muted-foreground">{module.detail}</span></span>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground"/>
        </Link>
      </li>;
    })}</ul></div>}
  </section>;
}
