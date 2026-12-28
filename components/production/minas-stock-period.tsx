import { buildMinasExceptionCsv, downloadMinasExceptionCsv } from '@/lib/production/minas-stock-period-exception-export.mjs';

export type MinasStockPeriodSummary={
 start:string;end:string;source:string|null;sourceCutoff:string;expectedDays:number;balancedDays:number;
 peumoTons:number|null;donJaimeTons:number|null;transportTons:number|null;consumptionTons:number|null;
 openingTons:number|null;closingTons:number|null;adjustmentsTons:number|null;residualTons:number|null;
 exceptions:{date:string;status:string;adjustmentTons:number|null}[];
};

const format=new Intl.NumberFormat('es-CL',{maximumFractionDigits:3});
const tons=(amount:number|null)=>amount===null?'Sin dato completo':format.format(amount)+' t';
const signed=(amount:number)=>amount>0?'+'+tons(amount):tons(amount);

export function MinasStockPeriod({period,availableDates,onChooseDate}:{period:MinasStockPeriodSummary;availableDates:string[];onChooseDate:(date:string)=>void}){
 const dates=new Set(availableDates);
 const canExport=buildMinasExceptionCsv(period)!==null;
 return <section aria-label="Conciliación del período en Minas" className="min-w-0 space-y-4 border-t pt-5">
  <div><h2 className="text-lg font-semibold">Conciliación del período en Minas</h2>
   <p className="mt-1 text-sm">Desde <time dateTime={period.start}>{period.start}</time> hasta el cierre elegido <time dateTime={period.end}>{period.end}</time>.</p>
   <p className="mt-1 break-words text-xs text-muted-foreground">{period.source??'Planilla sin nombre'} · Corte del archivo <time dateTime={period.sourceCutoff}>{period.sourceCutoff}</time>.</p>
   <p className="mt-1 text-xs text-muted-foreground">{period.balancedDays} de {period.expectedDays} días cuadran con la planilla. Los días sin respaldo no se cuentan como cero. Esta conciliación no acredita recepción física.</p>
  </div>
  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
   {([
    ['Extracción Peumo',period.peumoTons],['Extracción Don Jaime',period.donJaimeTons],['Stock inicial',period.openingTons],
    ['Transporte informado',period.transportTons],['Consumo de Planta',period.consumptionTons],['Ajustes de apertura',period.adjustmentsTons],
    ['Stock final informado',period.closingTons],['Diferencia residual',period.residualTons],
   ] as const).map(([label,amount])=><div key={label} className="min-w-0 rounded-md bg-muted/35 p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-sm font-semibold tabular-nums">{tons(amount)}</dd></div>)}
  </dl>
  <div className="flex flex-wrap items-center gap-2">
   <button type="button" className="min-h-10 rounded-md border px-3 text-sm disabled:opacity-50" disabled={!canExport} onClick={()=>downloadMinasExceptionCsv(period)}>Descargar excepciones CSV</button>
   {!canExport&&<p className="text-xs text-muted-foreground" role="status">{period.exceptions.length?'El período no tiene evidencia suficiente para descargar.':'Sin excepciones del período para descargar.'}</p>}
  </div>
  {period.exceptions.length>0&&<details className="rounded-md bg-muted/35 px-3 py-2">
   <summary className="cursor-pointer py-1 text-sm font-medium">Días por revisar ({period.exceptions.length})</summary>
   <ul className="divide-y">
    {period.exceptions.map(entry=><li key={entry.date} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
     <span><time className="font-medium" dateTime={entry.date}>{entry.date}</time> · {entry.status==='difference'?'Diferencia de balance':entry.status==='source_balanced'?'Revisar continuidad':'Falta evidencia'}{entry.adjustmentTons!==null&&entry.adjustmentTons!==0?' · Ajuste de apertura '+signed(entry.adjustmentTons):''}</span>
     {dates.has(entry.date)?<button type="button" className="min-h-9 text-primary underline underline-offset-4" aria-label={'Abrir cierre '+entry.date} onClick={()=>onChooseDate(entry.date)}>Abrir cierre</button>:<span className="text-muted-foreground">Sin cierre disponible</span>}
    </li>)}
   </ul>
  </details>}
 </section>;
}
