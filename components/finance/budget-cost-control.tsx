'use client';

import {useMemo,useState} from 'react';
import {budgetCostControl,budgetCostMonths,type BudgetEvidenceBook,type BudgetCostValue} from '@/lib/finance/budget-cost-control.mjs';
import {currentChileDate} from '@/lib/production/engineering-plan-period.mjs';

const amount=new Intl.NumberFormat('es-CL',{maximumFractionDigits:2});
const money=(value:number|null)=>value===null?'Sin dato':'US$ '+amount.format(value);
const signed=(value:number|null)=>value===null?'—':(value>0?'+':'')+money(value);

function Value({value}:{value:BudgetCostValue|null}){
 return value?<span title={value.address+' · '+(value.kind==='input'?'Valor numérico guardado':'Fórmula y dependencias coinciden con valor guardado')}>{money(value.amount)}</span>:<span className="text-muted-foreground">Sin dato</span>;
}

export function BudgetCostControl({book}:{book:BudgetEvidenceBook}){
 const today=currentChileDate();
 const [month,setMonth]=useState(()=>today.startsWith('2027-')?Number(today.slice(5,7)):1);
 const result=useMemo(()=>budgetCostControl(book,month,today),[book,month,today]);
 if(!result)return null;
 return <section aria-labelledby="presupuesto-control-costos" className="space-y-3 rounded-md border bg-card p-3 sm:p-4">
  <div className="flex flex-wrap items-start justify-between gap-2">
   <div><h3 id="presupuesto-control-costos" className="text-base font-semibold">Control de costos por departamento</h3><p className="mt-1 text-xs text-muted-foreground">Presupuesto original y real del mismo mes · US$ · referencia documental, no aprobación.</p></div>
   <label className="flex items-center gap-2 text-xs font-medium">Período<select value={month} onChange={e=>setMonth(Number(e.target.value))} className="min-h-10 rounded-md border bg-background px-2">
    {budgetCostMonths.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
   </select></label>
  </div>
  {result.layout==='unverified'?<p role="status" className="text-sm text-muted-foreground">Las hojas o cabeceras no permiten verificar una estructura común en US$. Revisa el documento original.</p>:<>
   <div className="flex flex-wrap gap-x-5 gap-y-1 border-b pb-2 text-xs text-muted-foreground">
    <span>Referencias informadas: <strong className="text-foreground">{result.completeBudget}/{result.rows.length}</strong></span>
    <span>Real informado: <strong className="text-foreground">{result.completeActual}/{result.rows.length}</strong></span>
    <span>Comparables: <strong className="text-foreground">{result.comparable}/{result.rows.length}</strong></span>
   </div>
   <ul aria-label="Comparación por departamento" className="divide-y">
    {result.rows.map(row=><li className="grid gap-1 py-2 sm:grid-cols-[minmax(8rem,1.2fr)_minmax(0,2fr)] sm:items-center" key={row.key}>
      <p className="text-sm font-medium">{row.label}</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs tabular-nums sm:grid-cols-3">
       <div><dt className="text-muted-foreground">Presupuesto</dt><dd className="font-medium"><Value value={row.budget}/></dd></div>
       <div><dt className="text-muted-foreground">Real</dt><dd className="font-medium"><Value value={row.actual}/></dd></div>
       <div className="col-span-2 sm:col-span-1"><dt className="text-muted-foreground">Brecha (real - ppto.)</dt><dd>{signed(row.gap)}{row.percent!==null?' · '+amount.format(row.percent)+'%':''}</dd></div>
      </dl>
    </li>)}
   </ul>
   <p role="status" className="text-xs text-muted-foreground">{result.monthState==='future'?'El mes aún no comienza. No se considera realizado ni se calcula brecha.':result.monthState==='open'?'El mes está en curso. El real disponible es informativo, sin comparación de mes completo.':'La diferencia documental solo se calcula con ambos valores verificables; no acredita cierre contable ni autorización presupuestaria.'} Las celdas vacías, fórmulas sin respaldo o sin resultado guardado no equivalen a cero.</p>
  </>}
 </section>;
}
