'use client';

import Link from 'next/link';
import useSWR from 'swr';
import {ArrowRight} from 'lucide-react';
import {historicalDepartmentCosts,type BudgetCostReport} from '@/lib/finance/budget-cost-control.mjs';
import {DANIEL_MASTER_PATH,danielMasterMetricHref,type DanielMaster} from '@/lib/finance/daniel-master';
import {MANAGEMENT_PROFILE_HREF} from '@/lib/dashboard/management-profile.mjs';
import type {ManagementFocus} from '@/lib/gerencia/executive-focus.mjs';

const amount=new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0});
const month=new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',year:'numeric',month:'long'});
const get=async ([url]:readonly [string,string,string]):Promise<DanielMaster>=>{
 const response=await fetch(url,{credentials:'include',cache:'no-store'});
 if(!response.ok)throw Error('Informe no disponible');
 return response.json();
};

type BudgetOverview={document:{name:string}|null;control:BudgetCostReport|null};
const getBudget=async ([url]:readonly [string,string,string]):Promise<BudgetOverview>=>{
 const response=await fetch(url,{credentials:'include',cache:'no-store'});
 if(!response.ok)throw Error('Presupuesto no disponible');
 return response.json();
};

export function GerenciaCostControl({session,budget,financeAllowed}:{session:readonly [string,string];budget:ManagementFocus['budget'];financeAllowed:boolean}){
 const budgetResult=useSWR(budget.status==='available'?['/api/project-control/canonical-workbooks?costControl=1',...session] as const:null,getBudget,{revalidateOnFocus:false,shouldRetryOnError:false,dedupingInterval:300000});
 const control=budgetResult.error?null:budgetResult.data?.control;
 const result=useSWR(financeAllowed?['/api/finance/sources/daniel-master',...session] as const:null,get,{revalidateOnFocus:false,shouldRetryOnError:false});
 if(!financeAllowed&&budget.status==='not_enabled')return null;
 const report=financeAllowed&&!result.error&&result.data?historicalDepartmentCosts(result.data):null;
 return <section aria-label="Costos y presupuesto" className="space-y-2 rounded-md border p-3 sm:p-4">
  <h2 className="text-lg font-semibold">Costos y presupuesto</h2>
  <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-2">
   <div><h3 className="text-sm font-medium">Presupuesto 2027</h3><p className="mt-1 text-xs text-muted-foreground">{budget.status==='available'?'Documento de referencia · control mensual en US$.':budget.status==='unavailable'?'Acceso al documento no verificable.':'Documento no habilitado para esta cuenta.'}</p></div>
   {budget.status==='available'&&<Link href="/dashboard/presupuestos-2027" prefetch={false} className="inline-flex min-h-10 items-center gap-1 text-sm font-medium underline underline-offset-4">Control por departamento <ArrowRight aria-hidden="true" className="size-4"/></Link>}
   {budget.status==='available'&&<div className="w-full basis-full text-xs">
    {control&&control.layout==='matched'?<><dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
     <div><dt className="text-muted-foreground">Período</dt><dd className="mt-0.5 text-sm font-medium capitalize">{month.format(new Date(control.period+'-01T12:00:00Z'))}</dd></div>
     <div><dt className="text-muted-foreground">Presupuesto informado</dt><dd className="mt-0.5 text-sm font-semibold tabular-nums">{control.completeBudget}/{control.rows.length} áreas</dd></div>
     <div><dt className="text-muted-foreground">Real informado</dt><dd className="mt-0.5 text-sm font-medium tabular-nums">{control.monthState==='future'?'No iniciado':control.completeActual+'/'+control.rows.length+' áreas'}</dd></div>
    </dl><p className="mt-2 text-muted-foreground">{control.monthState==='future'?'Período aún no iniciado; no acredita ejecución.':control.monthState==='open'?'Mes en curso; sin desviación de mes completo.':control.comparable+' áreas con comparación documental.'} No acredita aprobación presupuestaria.</p></>:<p className="text-muted-foreground" role="status">{budgetResult.isLoading?'Consultando referencia…':budgetResult.error?'No pudo verificarse la referencia.':'Sin documento o estructura comparable.'}</p>}
   </div>}
  </div>
  {!financeAllowed?<div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Costos ejecutados de Finanzas: acceso no habilitado para esta cuenta.</p><Link href={MANAGEMENT_PROFILE_HREF} prefetch={false} className="inline-flex min-h-10 items-center text-xs font-medium underline underline-offset-4">Ver accesos</Link></div>:
   <div><h3 className="text-sm font-medium">Costos históricos reportados{report?' · '+month.format(new Date(report.period+'T12:00:00Z')):''}</h3>
    {report?<>
     <p className="mt-1 text-xs text-muted-foreground">Fuente: {report.source}. CLP del mes informado, no ejecución actual ni comparativo con 2027.</p>
     {report.total!==null&&<p className="mt-1 text-xl font-semibold tabular-nums">{amount.format(report.total)}</p>}
     <dl className="mt-2 divide-y text-xs">{report.rows.map(row=><div key={row.code} className="flex flex-wrap items-center justify-between gap-2 py-2"><dt>{row.id?<Link href={danielMasterMetricHref(row.id)} prefetch={false} className="inline-flex min-h-9 items-center underline underline-offset-4">{row.label}</Link>:row.label}</dt><dd className="font-medium tabular-nums">{row.value===null?'Sin dato':amount.format(row.value)}</dd></div>)}</dl>
     <p className="text-xs text-muted-foreground">{report.reconciled?'Las cinco áreas suman el total reportado; ventas incluidas en administración.':'El total de áreas no se pudo reconciliar con el total reportado.'}</p>
    </>:<p role="status" className="mt-1 text-xs text-muted-foreground">{result.isLoading?'Consultando informe…':result.error?'Informe no verificable.':'Sin informe mensual con evidencia suficiente.'}</p>}
    <Link href={DANIEL_MASTER_PATH} prefetch={false} className="inline-flex min-h-10 items-center gap-1 text-xs font-medium underline underline-offset-4">Consultar informe de Finanzas <ArrowRight aria-hidden="true" className="size-3"/></Link>
   </div>}
 </section>;
}
