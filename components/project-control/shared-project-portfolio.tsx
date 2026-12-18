'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { projectEvidenceHref, sharedProjectId, visibleProjectRows } from '@/lib/project-control/project-review-links.mjs';
import { legalBudgetYear, legalProjectContractHref, legalProjectYearHref } from '@/lib/project-control/legal-contract-focus.mjs';
import type { LegalProjectContractPreview } from '@/lib/project-control/legal-project-contracts.mjs';
import { Button } from '@/components/ui/button';
import { DanielReconciliationPanel } from '@/components/project-control/daniel-reconciliation-panel';

type Project = { id:string; project_name:string; requesting_area:string; status:string; target_date:string|null; allocated_clp:string|null; contract_count:number; physical_progress_pct:number|null };
type Center = { id:string; name:string; budget_clp:string; allocated_clp:string; unallocated_clp:string };
type Portfolio = { area:'engineering'|'legal'|'finance'; year:number; budget_version:number|null; centers:Center[]; projects:Project[]; project_total:number; accounting_connected:boolean; commitments_connected:boolean; legalContracts?:(LegalProjectContractPreview&{projectId:string}); legalContractsUnavailable?:boolean };
const pesos = (value:string|null) => value===null ? 'Sin asignar' : /^-?\d+$/.test(value) ? '$ '+BigInt(value).toLocaleString('es-CL') : 'No verificable';
const descriptions = { engineering:'Revisa la cartera y el avance físico.', legal:'Revisa los proyectos y sus vínculos contractuales.', finance:'Revisa las asignaciones del presupuesto y su distribución por centro de costo.' };

export function SharedProjectPortfolio({legalReview=false}:{legalReview?:boolean}={}){
 const [open,setOpen]=useState(false);
 const [focusProject,setFocusProject]=useState<string|null>(null);
 const [year,setYear]=useState(2027);
 useEffect(()=>{
   const params=new URLSearchParams(window.location.search);
   const id=sharedProjectId(params.get('project'));
   if(params.getAll('project').length===1&&id){
     setFocusProject(id);
     if(params.getAll('year').length===1){
       const restored=legalBudgetYear(params.get('year'));
       if(restored)setYear(restored);
     }
     setOpen(true);
   }
 },[]);
 const [retry,setRetry]=useState(0);
 const [result,setResult]=useState<{year:number;retry:number;focus:string|null;data?:Portfolio;error?:number}|null>(null);
 useEffect(()=>{
   if(!open)return;
   setResult(null);
   const controller=new AbortController();
   let active=true;
   const params=new URLSearchParams({year:String(year)});
   const contractProject=legalReview?focusProject:null;
   if(contractProject)params.set('legalProject',contractProject);
   fetch('/api/project-control/portfolio?'+params,{credentials:'include',cache:'no-store',signal:controller.signal})
     .then(async response=>{
       if(!response.ok){if(active)setResult({year,retry,focus:focusProject,error:response.status});return;}
       const data:Portfolio=await response.json();
       if(!Array.isArray(data.projects)||!Array.isArray(data.centers)||!Object.hasOwn(descriptions,data.area)||data.year!==year)throw new Error('Invalid portfolio');
       if(active)setResult({year,retry,focus:focusProject,data});
     })
     .catch(()=>{if(active)setResult({year,retry,focus:focusProject,error:503});});
   return ()=>{active=false;controller.abort();};
 },[open,year,retry,legalReview,focusProject]);
 const current=result?.year===year&&result.retry===retry&&result.focus===focusProject?result:null;
 const data=current?.data;
 const visibleProjects=visibleProjectRows(data?.projects??[],focusProject);
 function clearFocus(){
   setFocusProject(null);
   const url=new URL(window.location.href);
   url.searchParams.delete('project');
   url.searchParams.delete('year');
   window.history.replaceState(null,'',url);
 }
 const years=Array.from(new Set([2027,2028,2029,2030,2031,year])).sort((a,b)=>a-b);
 const closeHref=data?.area==='finance'?'/dashboard/finanzas/cierre-mensual':data?.area==='engineering'?'/dashboard/ingenieria/proyectos/cierre-mensual':data?.area==='legal'?'/dashboard/legal/cierre-mensual':null;
 return <section id="cartera-compartida" className="scroll-mt-20 rounded-xl bg-card" aria-label="Cartera compartida de proyectos">
   <details open={open} onToggle={event=>{if(event.target!==event.currentTarget||event.currentTarget.open===open)return;setOpen(event.currentTarget.open);setResult(null);}}>
     <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Control de proyectos y presupuesto<span className="mt-1 block text-xs font-normal text-muted-foreground">Cartera compartida entre Ingeniería, Legal y Finanzas</span></summary>
     {closeHref&&<div className="px-4 pt-2"><Link className="inline-flex rounded-md bg-muted px-3 py-2 text-sm hover:bg-muted/70" href={closeHref}>Cierre mensual por proyecto</Link></div>}
     {open?<div className="space-y-4 p-4">
       {focusProject?<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/65 p-3">
         <p role="status" className="text-sm font-medium">Vista de un proyecto</p>
         <Button type="button" variant="ghost" size="sm" onClick={clearFocus}>Ver toda la cartera</Button>
       </div>:null}
       <div className="flex flex-wrap items-center justify-between gap-3">
         <label className="flex items-center gap-2 text-sm">Año presupuestario<select className="min-h-10 rounded-md border bg-background px-3" value={year} onChange={event=>setYear(Number(event.target.value))}>{years.map(y=><option key={y} value={y}>{y}</option>)}</select></label>
         <Button variant="outline" size="sm" onClick={()=>setRetry(n=>n+1)}>Actualizar</Button>
       </div>
       {!current?<p role="status" className="text-sm text-muted-foreground">Consultando cartera…</p>:current.error?<p role="status" className="text-sm text-muted-foreground">{current.error===401||current.error===403?'No tienes acceso a esta cartera.':'No se pudo consultar la cartera. Usa Actualizar para reintentar.'}</p>:data?<>
         <p className="text-sm text-muted-foreground">{descriptions[data.area]}</p>
         <div aria-label="Resumen de toda la cartera" className="grid grid-cols-2 gap-3 rounded-lg bg-muted/45 p-3">
           <div><p className="text-xs text-muted-foreground">Proyectos registrados</p><p className="text-xl font-semibold tabular-nums">{data.project_total}</p></div>
           <div><p className="text-xs text-muted-foreground">Presupuesto de la cartera</p><p className="text-sm font-semibold">{data.budget_version===null?'Pendiente de aprobación':'Versión '+data.budget_version}</p></div>
         </div>
         {!data.accounting_connected||!data.commitments_connected?<p className="text-xs text-muted-foreground">Ejecución contable y compromisos aún no conciliados. Las asignaciones no representan gasto ni saldo disponible para gastar.</p>:null}
         {visibleProjects.length===0?<p className="text-sm text-muted-foreground">{focusProject?'El proyecto del enlace no está disponible en esta cartera. No se muestran datos de otro proyecto.':'Ingeniería aún no ha registrado proyectos en esta cartera.'}</p>:<div className="space-y-1 rounded-lg bg-muted/40 p-1">{visibleProjects.map(p=><article key={p.id} className="grid gap-3 rounded-md bg-background/60 p-3 md:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))]">
           <div><h3 className="break-words text-sm font-medium">{p.project_name}</h3><p className="text-xs text-muted-foreground">{p.requesting_area} · {p.status==='draft'?'Borrador':'En revisión'}</p></div>
           <div><p className="text-xs text-muted-foreground">Asignación CLP</p><p className="break-words text-sm font-medium tabular-nums">{pesos(p.allocated_clp)}</p></div>
           <div><p className="text-xs text-muted-foreground">Avance físico</p><p className="text-sm">{p.physical_progress_pct===null?'Sin registro':p.physical_progress_pct+'%'}</p></div>
           <div><p className="text-xs text-muted-foreground">Contratos vinculados</p><p className="text-sm">{p.contract_count}</p></div>
           {legalReview&&data.area==='legal'&&!focusProject?<div className="md:col-span-4">
             {legalProjectYearHref(p.id,year)?<a href={legalProjectYearHref(p.id,year)??undefined} className="inline-flex min-h-10 items-center rounded-md bg-muted px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-primary">Revisar contratos: {p.project_name}</a>:null}
           </div>:null}
           {data.area==='finance'?<div className="flex flex-wrap items-center gap-2 md:col-span-4">
             {([{kind:'invoice',label:'Revisar facturas sugeridas'},{kind:'order',label:'Revisar OC sugeridas'}]).map(({kind,label})=>{
               const href=projectEvidenceHref(kind,p.id);
               return href?<Link key={kind} href={href} className="inline-flex min-h-10 items-center rounded-md bg-muted px-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-primary">{label}</Link>:null;
             })}
             <p className="w-full text-xs text-muted-foreground">Abre el mes actual. Son propuestas de origen, no imputaciones confirmadas.</p>
           </div>:null}
         </article>)}</div>}
         {legalReview&&data.area==='legal'&&focusProject&&visibleProjects.length>0?<section aria-label="Revisión contractual" className="space-y-3 rounded-lg bg-muted/45 p-4">
           <h3 className="text-base font-medium">Contratos del proyecto</h3>
           <p className="text-sm text-muted-foreground">Legal contrasta el alcance con el contrato y su respaldo. Un vínculo no es conformidad, recepción ni autorización de pago.</p>
           {data.legalContractsUnavailable?<p role="alert" className="text-sm">No se pudieron verificar los vínculos. Usa Actualizar para reintentar.</p>:
           data.legalContracts?.projectId===focusProject?<>
             <p role="status" className="text-xs font-medium">{data.legalContracts.total===0?'No hay contratos vinculados en MOTIL. Esto no acredita que no existan contratos.':`${data.legalContracts.rows.length} de ${data.legalContracts.total} vínculos consultables${data.legalContracts.truncated?' · vista parcial':''}.`}</p>
             {data.legalContracts.unverified>0?<p className="text-xs">Hay vínculos cuyo contrato no se pudo verificar.</p>:null}
             {data.legalContracts.rows.length?<ul className="space-y-2">{data.legalContracts.rows.map(c=>{
               const detailHref=legalProjectContractHref(c.id,focusProject,year);
               return <li key={c.id} className="space-y-1 rounded-md bg-card p-3 text-sm">
               <p className="break-words font-medium">{c.number?c.number+' · ':''}{c.title??'Contrato sin título registrado'}</p>
               <p className="text-xs text-muted-foreground">{c.status?'Estado en registro: '+c.status:'Estado no informado'}{c.endDate?' · Vence '+c.endDate:''}</p>
               <p className="break-words text-xs">Referencia del vínculo: {c.reference??'Sin referencia registrada'}</p>
               <p className="text-xs font-medium">{c.hasFile?'Archivo registrado en la ficha contractual':'Sin archivo contractual registrado'}</p>
               {detailHref?<Link href={detailHref} prefetch={false} className="inline-flex min-h-10 items-center text-xs font-semibold underline">Abrir control de este contrato</Link>:null}
             </li>})}</ul>:null}
           </>:<p role="status" className="text-sm">Consultando contratos vinculados…</p>}
         </section>:null}
         {focusProject?null:data.area==='finance'||data.area==='engineering'?<DanielReconciliationPanel key={year} year={year} area={data.area}/>:null}
         {!focusProject&&data.project_total>data.projects.length?<p className="text-xs text-muted-foreground">Mostrando {data.projects.length} de {data.project_total} proyectos.</p>:null}
         {!focusProject&&data.budget_version!==null?<details className="rounded-md border"><summary className="cursor-pointer px-3 py-3 text-sm font-medium">Distribución por centro de costo</summary><div className="divide-y border-t">{data.centers.length?data.centers.map(c=><div key={c.id} className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4"><p className="break-words text-sm font-medium">{c.name}</p><div><p className="text-xs text-muted-foreground">Presupuesto</p><p className="break-words text-sm">{pesos(c.budget_clp)}</p></div><div><p className="text-xs text-muted-foreground">Asignado</p><p className="break-words text-sm">{pesos(c.allocated_clp)}</p></div><div><p className="text-xs text-muted-foreground">Sin asignar</p><p className="break-words text-sm">{pesos(c.unallocated_clp)}</p></div></div>):<p className="p-3 text-sm text-muted-foreground">No hay centros de costo en la versión aprobada.</p>}</div></details>:null}
       </>:null}
     </div>:null}
   </details>
 </section>;
}

