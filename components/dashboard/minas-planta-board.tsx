'use client';

import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {ArrowRight,Mountain} from 'lucide-react';
import useSWR from 'swr';
import {useModuleAccess} from '@/hooks/use-module-access';
import {Button} from '@/components/ui/button';
import {MonthEndScenarioView} from './month-end-scenario';
import {MINAS_PLANTA_API,MINAS_PLANTA_PATH,type MinasPlantaPeriod,type ShiftCoverageState,type ExtractionReference,type ProductionComparison} from '@/lib/production/minas-planta-period.mjs';

import {REPORTED_STOCK_API,reportedStockSnapshot,type ReportedStockSnapshot} from '@/lib/production/gerencia-reported-stock.mjs';

const format=new Intl.NumberFormat('es-CL',{maximumFractionDigits:3});
const date=new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const day=(value:string)=>date.format(new Date(value+'T12:00:00Z'));
const figure=(n:number|null,unit:string)=>n===null?'No verificable':format.format(n)+' '+unit;
const referenceFigure=(row:ExtractionReference|null|undefined)=>row?format.format(row.amount)+' '+(row.unit??'t · base sin confirmar'):'Sin referencia';
const comparisonLabels:Record<ProductionComparison['status'],string>={
  missing_actual:'Real no verificable',missing_reference:'Referencia no identificada',unknown_basis:'Base sin confirmar',
  different_basis:'Bases distintas',mixed_actual_basis:'Bases reales no agregables',mixed_reference_basis:'Referencias no agregables',zero_reference:'Referencia cero · sin porcentaje',comparable:'Comparable',
};
const signed=(n:number,unit:string)=>(n>0?'+':'')+figure(n,unit);
function ComparisonOutcome({comparison,unit}:{comparison:ProductionComparison|undefined;unit:string}){
  if(!comparison)return <span className="text-muted-foreground">Comparación pendiente</span>;
  if(comparison.gap===null)return <span className="text-muted-foreground">{comparisonLabels[comparison.status]} · sin brecha ni %</span>;
  return <span>Brecha {signed(comparison.gap,unit)}{comparison.compliance===null?' · sin porcentaje':' · '+format.format(comparison.compliance)+'%'}</span>;
}
const programLabels={received:'Recibido · borrador',approved:'Registrado como aprobado/activo',missing:'Sin programa documentado',conflict:'Programa en conflicto',unavailable:'Programa no verificable'};
const reasons={extraction_unverified:'No hay un corte de extracción con las dos minas verificadas.',unit_unverified:'La extracción no tiene base seca confirmada. No se resta de las toneladas secas de Planta.',plant_incomplete:'Faltan turnos con tonelaje seco verificable o hay registros ambiguos en el mismo período.'};
const shiftLabels:Record<ShiftCoverageState,string>={missing:'sin registro',duplicate:'registros duplicados',invalid_dry_tons:'tonelaje seco no verificable',verified:'verificado'};
const get=async ([url]:readonly [string,string,string]):Promise<MinasPlantaPeriod>=>{
  const r=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!r.ok)throw Error('No se pudo verificar el corte de Minas y Planta.');
  return r.json();
};

const stockFormat=new Intl.NumberFormat('es-CL',{maximumFractionDigits:2});
const stockFigure=(n:number|null)=>n===null?'Sin dato':stockFormat.format(n)+' t';
const getStock=async ([url]:readonly [string,string,string]):Promise<ReportedStockSnapshot|null>=>{
  const res=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!res.ok)throw Error('No se pudo consultar el stock.');
  return reportedStockSnapshot(await res.json());
};
function ReportedStock({organizationId,userId}:{organizationId:string;userId:string}){
  const {data,error,isLoading}=useSWR([REPORTED_STOCK_API,organizationId,userId] as const,getStock,{revalidateOnFocus:true,shouldRetryOnError:false});
  const stock=error?null:data;
  return <section aria-label="Stock de mineral informado" className="border-t pt-3">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h3 className="text-sm font-medium">Stock de mineral informado</h3>
      {stock&&<p className="text-xs text-muted-foreground">Corte: {day(stock.cutoff)} · {stock.age===0?'hoy':stock.age+' días de antigüedad'}</p>}
    </div>
    {!stock?<p role="status" className="mt-2 text-xs text-muted-foreground">{error?'No se pudo consultar el stock.':isLoading?'Consultando stock…':'Sin corte de stock verificable.'}</p>:<>
      <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-xs text-muted-foreground">Stock en Planta</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{stockFigure(stock.plant)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Stock mineral total</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums">{stockFigure(stock.total)}</dd></div>
      </dl>
      {stock.monthFlow&&<div className="mt-2 border-t pt-2 text-xs">
        <p className="font-medium">Flujo de stock del {day(stock.monthFlow.start)} al {day(stock.monthFlow.through)}</p>
        <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
          <div><dt className="text-muted-foreground">Saldo inicial</dt><dd className="font-medium tabular-nums">{stockFigure(stock.monthFlow.opening)}</dd></div>
          <div><dt className="text-muted-foreground">Transporte informado</dt><dd className="font-medium tabular-nums">{stockFigure(stock.monthFlow.transport)}</dd></div>
          <div><dt className="text-muted-foreground">Consumo informado</dt><dd className="font-medium tabular-nums">{stockFigure(stock.monthFlow.consumption)}</dd></div>
        </dl>
        <p className="mt-1 text-muted-foreground">{stock.monthFlow.balancedDays} de {stock.monthFlow.expectedDays} días cuadran con planilla. Ajustes: {stockFigure(stock.monthFlow.adjustments)} · residual: {stockFigure(stock.monthFlow.residual)}. Sin acreditar recepción física ni equivalencia t/TMS.</p>
      </div>}
      <p className="mt-2 text-xs text-muted-foreground">Fuente: {stock.source}. Saldos informados, no se suman ni equivalen a tratamiento.</p>
      <Link href={'/dashboard/produccion/minas?date='+encodeURIComponent(stock.cutoff)} prefetch={false} className="inline-flex min-h-9 items-center gap-1 text-xs font-medium underline underline-offset-4">Ver cierre de stock <ArrowRight aria-hidden="true" className="size-3"/></Link>
    </>}
  </section>;
}

export function MinasPlantaBoard({workspace=false,initialMonth='',initialCut=null,focusGaps=false}:{workspace?:boolean;initialMonth?:string;initialCut?:string|null;focusGaps?:boolean}){
  const a=useModuleAccess();
  const allowed=a.ready&&a.canView('prod_operaciones')&&a.organizationId&&a.userId;
  const [selected,setSelected]=useState(initialMonth);
  const [selectedCut,setSelectedCut]=useState(initialCut);
  const [input,setInput]=useState(initialMonth);
  const gapRef=useRef<HTMLDetailsElement>(null);
  const key=allowed?[MINAS_PLANTA_API+(selected?'?mes='+encodeURIComponent(selected):'')+(selectedCut?'&corte='+encodeURIComponent(selectedCut):''),a.organizationId!,a.userId!] as const:null;
  const {data,error,isLoading,mutate}=useSWR(key,get,{revalidateOnFocus:true,shouldRetryOnError:false});
  useEffect(()=>{if(workspace&&focusGaps&&!error&&data?.plant.gaps.length&&gapRef.current){gapRef.current.open=true;gapRef.current.scrollIntoView({block:'start'});}},[workspace,focusGaps,error,data?.month,data?.plant.gaps.length]);
  if(!a.ready)return workspace?<p role="status">Verificando acceso a Producción…</p>:null;
  if(!allowed)return workspace?<p role="status">Se requiere acceso al módulo de Producción.</p>:null;
  const report=!error&&data&&(!selected||data.month===selected)&&(!selectedCut||data.through===selectedCut)?data:null;
  const max=report&&report.difference!==null?Math.max(report.extraction.value??0,report.plant.value??0):0;
  return <section aria-labelledby="minas-planta-corte" className="space-y-4 rounded-lg border bg-card p-4 sm:p-5">
    <div>
      <h2 id="minas-planta-corte" className="flex items-center gap-2 font-heading text-xl font-light"><Mountain aria-hidden="true" className="size-4 text-primary"/> Minas y Planta · cierre del período</h2>
      <p className="mt-1 text-sm text-muted-foreground">Extracción, tratamiento y stock de mineral con sus respectivos cortes.</p>
    </div>
    {workspace&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();if(input===selected&&!selectedCut)void mutate();else if(input){setSelectedCut(null);setSelected(input);}}}>
      <label className="grid gap-1 text-sm">Mes
        <input type="month" required value={input||selected||report?.month||''} onChange={e=>setInput(e.target.value)}
          className="min-h-10 rounded-md bg-background px-3"/>
      </label>
      <Button type="submit">Consultar mes</Button>
      {selectedCut&&<p className="basis-full text-xs text-muted-foreground">Corte seleccionado: {day(selectedCut)}. <button type="button" className="font-medium underline" onClick={()=>setSelectedCut(null)}>Ver último corte del mes</button></p>}
    </form>}
    {!report?<p role="status" className="text-sm text-muted-foreground">{isLoading?'Consultando las fuentes…':'No se pudo verificar el corte de Minas y Planta.'}</p>:
      <>
        <p className="text-xs text-muted-foreground">Período: {day(report.start)} al {day(report.through)} · Chile</p>
        <div className="grid divide-y overflow-hidden rounded-md border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <section aria-label="Extracción en Minas" className="min-w-0 space-y-2 p-3 sm:p-4">
            <h3 className="text-sm font-medium">Extracción · referencia al corte</h3>
            <p className="text-2xl font-semibold tabular-nums">{figure(report.extraction.value,report.extraction.unit??'t')}</p>
            {max>0&&<div aria-hidden="true" className="h-2 rounded-sm bg-primary/80" style={{width:((report.extraction.value??0)*100/max)+'%'}}/>}
            <dl aria-label="Real y referencia por faena" className="divide-y text-xs">{report.extraction.mines.map(row=><div key={row.mine} className="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <dt className="font-medium">{row.mine}<span className="mt-0.5 block font-normal text-muted-foreground">Al corte: {referenceFigure(row.expected)}</span><span className="block font-normal text-muted-foreground">Mes: {referenceFigure(row.target)}</span></dt>
              <dd className="font-medium tabular-nums sm:text-right"><span className="block">{figure(row.value,row.unit??'t')}</span><span className="mt-0.5 block font-normal"><ComparisonOutcome comparison={row.comparison} unit={row.unit??'t'}/></span></dd>
            </div>)}</dl>
            {(report.extraction.expected||report.extraction.target)&&<div className="space-y-1 border-t pt-2 text-xs"><p>Referencia total al corte: <strong>{referenceFigure(report.extraction.expected)}</strong></p><p>Total: <ComparisonOutcome comparison={report.extraction.comparison} unit={report.extraction.unit??'t'}/></p><p>Referencia del mes: <strong>{referenceFigure(report.extraction.target)}</strong></p><p className="text-muted-foreground">Referencia de la estadística, no acredita un programa aprobado. Sin porcentaje comparable si la base de masa no coincide o no está confirmada.</p></div>}
            {report.extraction.mines.some(row=>row.comparison?.status!=='comparable')&&<Link href="/dashboard/produccion/inteligencia" prefetch={false} className="inline-flex min-h-10 items-center gap-1 text-xs font-medium underline underline-offset-4">Consultar programa y referencia vigente de Minas <ArrowRight aria-hidden="true" className="size-3"/></Link>}
            {report.extraction.source&&<p className="break-words text-xs text-muted-foreground">Fuente: {report.extraction.source}</p>}
          </section>
          <section aria-label="Tratamiento en Planta" className="min-w-0 space-y-2 p-3 sm:p-4">
            <h3 className="text-sm font-medium">Tratado en Planta</h3>
            <p className="text-2xl font-semibold tabular-nums">{figure(report.plant.value,'TMS')}</p>
            {max>0&&<div aria-hidden="true" className="h-2 rounded-sm bg-secondary/80" style={{width:((report.plant.value??0)*100/max)+'%'}}/>}
            <p className="text-xs text-muted-foreground">{report.plant.state==='unavailable'?'Cobertura de turnos no verificada.':report.plant.sourceRows===0?'Sin registros de tratamiento seco en la fuente para el corte.':`${report.plant.coveredDays} de ${report.plant.expectedDays} días con ambos turnos y base seca verificada.`}</p>
            {report.plant.observedSubtotal!==null&&report.plant.coveredDays>0&&<p className="text-xs">Promedio observado: <strong>{figure(report.plant.observedSubtotal/report.plant.coveredDays,'TMS/día')}</strong> · sólo días con ambos turnos.</p>}
            <div className="border-t pt-2 text-xs">
              <p className="font-medium">Sin referencia de tratamiento comparable</p>
              <p className="mt-1 text-muted-foreground">El programa minero de mineral a planta no acredita una meta de tratamiento. No se calcula desviación ni porcentaje de Planta.</p>
              {report.program&&<p className="mt-1 text-muted-foreground">Programa minero: {programLabels[report.program.state]}{report.program.code?' · '+report.program.code:''}{report.program.start&&report.program.end?' · '+day(report.program.start)+' al '+day(report.program.end):''}{report.program.source?' · '+report.program.source:''}.</p>}
              <Link href="/dashboard/produccion/planta-metalurgia" prefetch={false} className="inline-flex min-h-10 items-center gap-1 font-medium underline underline-offset-4">Consultar Planta y Metalurgia <ArrowRight aria-hidden="true" className="size-3"/></Link>
            </div>
            {report.metallurgy&&report.plant.value!==null&&<div className="border-t pt-2">
              <dl aria-label="Indicadores metalúrgicos del mismo corte" className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-3">
                <div><dt className="text-muted-foreground">Ley cabeza ponderada</dt><dd className="mt-0.5 font-semibold tabular-nums">{figure(report.metallurgy.headGradePct,'%')}</dd></div>
                <div><dt className="text-muted-foreground">Recuperación ponderada</dt><dd className="mt-0.5 font-semibold tabular-nums">{figure(report.metallurgy.recoveryPct,'%')}</dd></div>
                <div><dt className="text-muted-foreground">Cobre fino calculado</dt><dd className="mt-0.5 font-semibold tabular-nums">{figure(report.metallurgy.recoveredFineTons,'t Cu')}</dd></div>
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">{report.metallurgy.coveredShifts??'—'} de {report.metallurgy.expectedShifts} turnos con cálculo completo. Ley ponderada por TMS, recuperación por cobre contenido; fino calculado, no despacho ni producción pesada.</p>
            </div>}
            {report.plant.value===null&&report.plant.observedSubtotal!==null&&<p className="text-xs">Subtotal de días completos: {figure(report.plant.observedSubtotal,'TMS')}. No representa todo el período.</p>}
            {!workspace&&report.plant.value===null&&report.plant.state!=='unavailable'&&report.plant.gaps.length>0&&<Link href={MINAS_PLANTA_PATH+'?mes='+encodeURIComponent(report.month)+'&corte='+encodeURIComponent(report.through)+'&cobertura=1#brechas-turnos'} prefetch={false} className="inline-flex min-h-9 items-center gap-1 text-xs font-medium underline underline-offset-4">Revisar {report.plant.gaps.length} días sin cobertura completa <ArrowRight aria-hidden="true" className="size-3"/></Link>}
          </section>
        </div>
        <div className="rounded-md bg-muted/40 p-3 text-sm">
          <p className="font-medium">Diferencia: tratado menos extraído</p>
          {report.difference!==null?
            <><p className="mt-1 text-lg font-semibold tabular-nums">{report.difference>0?'+':''}{figure(report.difference,'TMS')}</p>
              <p className="text-xs text-muted-foreground">Comparación del período, no una conciliación de stock ni una explicación de la diferencia.</p></>:
            <p className="mt-1 text-muted-foreground">{report.reason?reasons[report.reason]:'La comparación no se pudo verificar.'}</p>}
        </div>
        {report.monthEnd&&<MonthEndScenarioView model={report.monthEnd}/>}
        {workspace&&Boolean(report.plant.daily?.length)&&<details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">Tratamiento diario al mismo corte ({report.plant.coveredDays}/{report.plant.expectedDays} días completos)</summary>
          <dl className="mt-2 divide-y text-xs">{report.plant.daily.map(row=><div key={row.day} className="flex flex-wrap items-center justify-between gap-2 py-2"><dt>{day(row.day)}</dt><dd className="font-medium tabular-nums">{row.treated===null?<Link href={'/dashboard/produccion/planta-metalurgia?date='+encodeURIComponent(row.day)+'#turnos-revision'} className="underline underline-offset-4" prefetch={false}>Revisar turnos</Link>:figure(row.treated,'TMS')}</dd></div>)}</dl>
        </details>}
        {workspace&&report.plant.state!=='unavailable'&&report.plant.gaps.length>0&&<details id="brechas-turnos" ref={gapRef} className="scroll-mt-20 rounded-md bg-background/40 p-3 text-sm">
          <summary className="cursor-pointer font-medium">Ver qué falta por turno en Planta ({report.plant.gaps.length} días)</summary>
          <ul className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
            {report.plant.gapDetails?.length?report.plant.gapDetails.map(gap=><li key={gap.day} className="rounded-md bg-background/50 p-2">
              <p className="font-medium">{day(gap.day)}</p>
              <p>Turno A: {shiftLabels[gap.a]} · Turno B: {shiftLabels[gap.b]}</p>
              {gap.unexpected>0&&<p>Registros con turno distinto de A o B: {gap.unexpected}</p>}
              <Link href={'/dashboard/produccion/planta-metalurgia?date='+encodeURIComponent(gap.day)+'#turnos-revision'} prefetch={false} className="mt-1 inline-flex min-h-9 items-center gap-1 font-medium underline underline-offset-4">Buscar respaldo de turnos <ArrowRight aria-hidden="true" className="size-3"/></Link>
            </li>):report.plant.gaps.map(value=><li key={value}>{day(value)}</li>)}
          </ul>
        </details>}
      </>}
    {!workspace&&<ReportedStock organizationId={a.organizationId!} userId={a.userId!}/>}
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {workspace?<><Link href="/dashboard/produccion/minas" className="inline-flex min-h-10 items-center gap-1 underline">Abrir Minas</Link>
        {!report&&<Link href="/dashboard/produccion/planta-metalurgia" className="inline-flex min-h-10 items-center gap-1 underline">Abrir Planta</Link>}</>:
        <Link href={MINAS_PLANTA_PATH} prefetch={false} className="inline-flex min-h-10 items-center gap-2 font-medium">
          Ver otro período y cobertura <ArrowRight aria-hidden="true" className="size-4"/>
        </Link>}
    </div>
  </section>;
}
