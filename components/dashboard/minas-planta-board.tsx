'use client';

import Link from 'next/link';
import {useState} from 'react';
import {ArrowRight,Mountain} from 'lucide-react';
import useSWR from 'swr';
import {useModuleAccess} from '@/hooks/use-module-access';
import {Button} from '@/components/ui/button';
import {MINAS_PLANTA_API,MINAS_PLANTA_PATH,type MinasPlantaPeriod,type ShiftCoverageState} from '@/lib/production/minas-planta-period.mjs';

const format=new Intl.NumberFormat('es-CL',{maximumFractionDigits:3});
const date=new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const day=(value:string)=>date.format(new Date(value+'T12:00:00Z'));
const figure=(n:number|null,unit:string)=>n===null?'No verificable':format.format(n)+' '+unit;
const reasons={extraction_unverified:'No hay un corte de extracción con las dos minas verificadas.',unit_unverified:'La extracción no tiene base seca confirmada. No se resta de las toneladas secas de Planta.',plant_incomplete:'Faltan turnos con tonelaje seco verificable o hay registros ambiguos en el mismo período.'};
const shiftLabels:Record<ShiftCoverageState,string>={missing:'sin registro',duplicate:'registros duplicados',invalid_dry_tons:'tonelaje seco no verificable',verified:'verificado'};
const get=async ([url]:readonly [string,string,string]):Promise<MinasPlantaPeriod>=>{
  const r=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!r.ok)throw Error('No se pudo verificar el corte de Minas y Planta.');
  return r.json();
};

export function MinasPlantaBoard({workspace=false}:{workspace?:boolean}){
  const a=useModuleAccess();
  const allowed=a.ready&&a.canView('prod_operaciones')&&a.organizationId&&a.userId;
  const [selected,setSelected]=useState('');
  const [input,setInput]=useState('');
  const key=allowed?[MINAS_PLANTA_API+(selected?'?mes='+encodeURIComponent(selected):''),a.organizationId!,a.userId!] as const:null;
  const {data,error,isLoading,mutate}=useSWR(key,get,{revalidateOnFocus:true,shouldRetryOnError:false});
  if(!a.ready)return workspace?<p role="status">Verificando acceso a Producción…</p>:null;
  if(!allowed)return workspace?<p role="status">Se requiere acceso al módulo de Producción.</p>:null;
  const report=!error&&data&&(!selected||data.month===selected)?data:null;
  const max=report&&report.difference!==null?Math.max(report.extraction.value??0,report.plant.value??0):0;
  return <section aria-labelledby="minas-planta-corte" className="space-y-4 rounded-lg bg-muted/55 p-4 sm:p-5">
    <div>
      <h2 id="minas-planta-corte" className="flex items-center gap-2 font-heading text-xl font-light"><Mountain aria-hidden="true" className="size-4 text-primary"/> Minas y Planta · mineral extraído y tratado</h2>
      <p className="mt-1 text-sm text-muted-foreground">Extracción reportada por mina y tratamiento total de Planta. No se asigna el mineral tratado a una mina sin evidencia.</p>
    </div>
    {workspace&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();if(input===selected)void mutate();else if(input)setSelected(input);}}>
      <label className="grid gap-1 text-sm">Mes
        <input type="month" required value={input||selected||report?.month||''} onChange={e=>setInput(e.target.value)}
          className="min-h-10 rounded-md bg-background px-3"/>
      </label>
      <Button type="submit">Consultar mes</Button>
    </form>}
    {!report?<p role="status" className="text-sm text-muted-foreground">{isLoading?'Consultando las fuentes…':'No se pudo verificar el corte de Minas y Planta.'}</p>:
      <>
        <p className="text-xs text-muted-foreground">Período: {day(report.start)} al {day(report.through)} · Chile</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <section aria-label="Extracción en Minas" className="space-y-2 rounded-md bg-background/50 p-3">
            <h3 className="text-sm font-medium">Extracción reportada</h3>
            <p className="text-2xl font-semibold tabular-nums">{figure(report.extraction.value,report.extraction.unit??'t')}</p>
            {max>0&&<div aria-hidden="true" className="h-2 rounded-sm bg-amber-600 dark:bg-amber-300/75" style={{width:((report.extraction.value??0)*100/max)+'%'}}/>}
            <dl className="space-y-1 text-xs">{report.extraction.mines.map(row=><div key={row.mine} className="flex justify-between gap-2">
              <dt>{row.mine}</dt><dd className="font-medium tabular-nums">{figure(row.value,row.unit??'t')}</dd>
            </div>)}</dl>
            {report.extraction.source&&<p className="break-words text-xs text-muted-foreground">Fuente: {report.extraction.source}</p>}
          </section>
          <section aria-label="Tratamiento en Planta" className="space-y-2 rounded-md bg-background/50 p-3">
            <h3 className="text-sm font-medium">Tratado en Planta</h3>
            <p className="text-2xl font-semibold tabular-nums">{figure(report.plant.value,'TMS')}</p>
            {max>0&&<div aria-hidden="true" className="h-2 rounded-sm bg-emerald-700 dark:bg-emerald-300/75" style={{width:((report.plant.value??0)*100/max)+'%'}}/>}
            <p className="text-xs text-muted-foreground">{report.plant.state==='unavailable'?'Cobertura de turnos no verificada.':`${report.plant.coveredDays} de ${report.plant.expectedDays} días con ambos turnos y base seca verificada.`}</p>
            {report.plant.value===null&&report.plant.observedSubtotal!==null&&<p className="text-xs">Subtotal de días completos: {figure(report.plant.observedSubtotal,'TMS')}. No representa todo el período.</p>}
          </section>
        </div>
        <div className="rounded-md bg-background/40 p-3 text-sm">
          <p className="font-medium">Diferencia: tratado menos extraído</p>
          {report.difference!==null?
            <><p className="mt-1 text-lg font-semibold tabular-nums">{report.difference>0?'+':''}{figure(report.difference,'TMS')}</p>
              <p className="text-xs text-muted-foreground">Comparación del período, no una conciliación de stock ni una explicación de la diferencia.</p></>:
            <p className="mt-1 text-muted-foreground">{report.reason?reasons[report.reason]:'La comparación no se pudo verificar.'}</p>}
        </div>
        {workspace&&report.plant.state!=='unavailable'&&report.plant.gaps.length>0&&<details className="rounded-md bg-background/40 p-3 text-sm">
          <summary className="cursor-pointer font-medium">Ver qué falta por turno en Planta ({report.plant.gaps.length} días)</summary>
          <ul className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
            {report.plant.gapDetails?.length?report.plant.gapDetails.map(gap=><li key={gap.day} className="rounded-md bg-background/50 p-2">
              <p className="font-medium">{day(gap.day)}</p>
              <p>Turno A: {shiftLabels[gap.a]} · Turno B: {shiftLabels[gap.b]}</p>
              {gap.unexpected>0&&<p>Registros con turno distinto de A o B: {gap.unexpected}</p>}
            </li>):report.plant.gaps.map(value=><li key={value}>{day(value)}</li>)}
          </ul>
        </details>}
      </>}
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {workspace?<><Link href="/dashboard/produccion/minas" className="inline-flex min-h-10 items-center gap-1 underline">Abrir Minas</Link>
        <Link href="/dashboard/produccion/planta-metalurgia" className="inline-flex min-h-10 items-center gap-1 underline">Abrir Planta</Link></>:
        <Link href={MINAS_PLANTA_PATH} prefetch={false} className="inline-flex min-h-10 items-center gap-2 font-medium">
          Ver otro período y cobertura <ArrowRight aria-hidden="true" className="size-4"/>
        </Link>}
    </div>
  </section>;
}
