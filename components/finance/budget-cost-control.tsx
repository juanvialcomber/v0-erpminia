'use client';

import {useMemo,useState} from 'react';
import {budgetCostControl,budgetCostMonths,type BudgetEvidenceBook,type BudgetCostValue} from '@/lib/finance/budget-cost-control.mjs';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';

const amount=new Intl.NumberFormat('es-CL',{maximumFractionDigits:2});
const signed=(value:number|null)=>value===null?'—':(value>0?'+':'')+amount.format(value);
const columnLayout='sm:grid-cols-[minmax(0,1.2fr)_minmax(0,3fr)]';

function Value({value}:{value:BudgetCostValue|null}){
 return value?<span title={value.address+' · '+(value.kind==='input'?'Valor numérico guardado':'Fórmula y dependencias coinciden con valor guardado')}>{amount.format(value.amount)}</span>:<span className="text-muted-foreground" aria-label="Sin dato verificable">—</span>;
}

export function BudgetCostControl({book}:{book:BudgetEvidenceBook}){
 const today=currentChileDate();
 const [month,setMonth]=useState(()=>today.startsWith('2027-')?Number(today.slice(5,7)):1);
 const result=useMemo(()=>budgetCostControl(book,month,today),[book,month,today]);
 if(!result)return null;
 return <section aria-labelledby="presupuesto-control-costos" className="min-w-0 overflow-hidden rounded-lg border bg-card">
  <header className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
   <div><h2 id="presupuesto-control-costos" className="font-heading text-xl font-medium">Control de costos por departamento</h2><p className="mt-1 text-xs text-muted-foreground">US$ · comparación documental del mismo mes</p></div>
   <label className="grid gap-1 text-xs font-medium text-muted-foreground">Período<select value={month} onChange={e=>setMonth(Number(e.target.value))} className="min-h-11 rounded-md border bg-background px-3 text-sm font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring">
    {budgetCostMonths.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
   </select></label>
  </header>
  {result.layout==='unverified'?<p role="status" className="p-4 text-sm text-muted-foreground">No se pudo verificar una estructura común en US$. Consulta las hojas originales.</p>:<>
   <div className="grid grid-cols-2 gap-px border-b bg-border sm:grid-cols-3" aria-label="Cobertura de datos">
    <div className="bg-card p-3 sm:p-4"><p className="text-xs text-muted-foreground">Presupuesto informado</p><p className="mt-1 text-xl font-semibold tabular-nums">{result.completeBudget}<span className="text-sm font-normal text-muted-foreground">/{result.rows.length} áreas</span></p></div>
    <div className="bg-card p-3 sm:p-4"><p className="text-xs text-muted-foreground">Real informado</p><p className="mt-1 text-xl font-semibold tabular-nums">{result.monthState==='future'?<span className="text-sm">No iniciado</span>:<>{result.completeActual}<span className="text-sm font-normal text-muted-foreground">/{result.rows.length} áreas</span></>}</p></div>
    <div className="col-span-2 bg-card p-3 sm:col-span-1 sm:p-4"><p className="text-xs text-muted-foreground">Comparación disponible</p><p className="mt-1 text-xl font-semibold tabular-nums">{result.comparable}<span className="text-sm font-normal text-muted-foreground">/{result.rows.length} áreas</span></p></div>
   </div>
   <div className={'hidden border-b bg-muted/30 px-4 py-2 text-xs font-medium text-muted-foreground sm:grid sm:gap-4 '+columnLayout} aria-hidden="true">
      <span>Departamento</span><div className="grid grid-cols-3 gap-4 text-right"><span>Presupuesto</span><span>Real</span><span>Brecha</span></div>
   </div>
   <ul aria-label="Comparación por departamento" className="divide-y">
    {result.rows.map(row=><li className={'grid min-w-0 gap-2 px-4 py-3 sm:items-center sm:gap-4 '+columnLayout} key={row.key}>
      <p className="min-w-0 text-sm font-medium">{row.label}</p>
      <dl className="grid min-w-0 grid-cols-3 gap-2 tabular-nums sm:gap-4">
       <div className="min-w-0 sm:text-right"><dt className="text-xs text-muted-foreground sm:sr-only">Presupuesto</dt><dd className="break-words text-sm font-medium"><Value value={row.budget}/></dd></div>
       <div className="min-w-0 sm:text-right"><dt className="text-xs text-muted-foreground sm:sr-only">Real</dt><dd className="break-words text-sm font-medium"><Value value={row.actual}/></dd></div>
       <div className="min-w-0 sm:text-right"><dt className="text-xs text-muted-foreground sm:sr-only">Brecha (real - ppto.)</dt><dd className="break-words text-sm"><span className={row.gap===null?'text-muted-foreground':'font-medium'}>{signed(row.gap)}</span>{row.percent!==null&&<span className="block text-xs text-muted-foreground">{amount.format(row.percent)}% del ppto.</span>}</dd></div>
      </dl>
    </li>)}
   </ul>
   <footer className="space-y-1 border-t bg-muted/20 p-4 text-xs text-muted-foreground">
    <p role="status" className="font-medium text-foreground">{result.monthState==='future'?'Período aún no iniciado; no se calcula brecha.':result.monthState==='open'?'Mes en curso: real informativo, sin comparación de mes completo.':'Brecha documental = real − presupuesto. No acredita cierre ni aprobación.'}</p>
    <p>— Sin dato verificable. Las celdas vacías o las fórmulas sin respaldo no equivalen a cero.</p>
   </footer>
  </>}
 </section>;
}
