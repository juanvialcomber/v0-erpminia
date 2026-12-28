import type {MonthEndScenario,MonthEndRow} from '@/lib/production/month-end-scenario.mjs';

const integer=new Intl.NumberFormat('es-CL',{maximumFractionDigits:0});
const decimal=new Intl.NumberFormat('es-CL',{maximumFractionDigits:1});
const actual=new Intl.NumberFormat('es-CL',{maximumFractionDigits:3});
const date=new Intl.DateTimeFormat('es-CL',{day:'numeric',month:'short',timeZone:'UTC'});
const day=(v:string)=>date.format(new Date(v+'T12:00:00Z'));
const reasons:Record<MonthEndRow['status'],string>={
  missing:'Corte no verificable',unknown_basis:'Base de masa sin confirmar',
  short_sample:'Menos de 7 días de base',past_cut:'Cierre del mes pendiente',
  closed:'Cierre informado',scenario:'Ritmo observado',
};

export function MonthEndScenarioView({model}:{model:MonthEndScenario}){
  const historical=model.state==='past_cut';
  const closed=model.state==='closed';
  return <section aria-label="Escenario de cierre mensual" className="space-y-3 border-t pt-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 className="font-medium text-sm">{closed?'Cierre mensual · datos informados':'Escenario de cierre mensual'}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">Corte {day(model.through)} · cierre {day(model.end)}</p>
      </div>
      <span className="text-xs font-medium text-muted-foreground">{model.elapsedDays}/{model.totalDays} días calendario</span>
    </div>
    <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary/70" style={{width:100*model.elapsedDays/model.totalDays+'%'}}/></div>
    {model.daysAfterCut>0&&!closed&&<p className="text-xs text-muted-foreground">{model.daysAfterCut} {model.daysAfterCut===1?'día':'días'} desde el corte. No incorpora registros posteriores.</p>}
    {historical&&<p className="text-xs font-medium">Mes terminado; falta verificar el cierre completo. No se extrapola retrospectivamente.</p>}
    <div className="overflow-hidden rounded-md border">
      <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 bg-muted/40 px-3 py-2 text-xs text-muted-foreground sm:grid">
        <span>Área</span><span className="text-right">Ritmo diario</span><span className="text-right">{closed?'Real al cierre':'Al cierre · estimado'}</span>
      </div>
      <ul aria-label="Ritmo y cierre por área" className="divide-y">
        {model.rows.map(row=><li key={row.label} className="grid gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-3">
          <div className="min-w-0"><p className={'text-sm '+(row.label==='Extracción total'?'font-semibold':'font-medium')}>{row.label}</p>
            {row.estimate===null&&<p className="text-xs text-muted-foreground">{reasons[row.status]}</p>}</div>
          <dl className="grid grid-cols-2 gap-2 sm:col-span-2 sm:gap-3 text-xs">
            <div className="min-w-0 sm:text-right"><dt className="text-muted-foreground sm:sr-only">Ritmo diario</dt><dd className="mt-0.5 tabular-nums">{row.rate===null?'—':decimal.format(row.rate)+' '+row.unit+'/día'}</dd></div>
            <div className="min-w-0 sm:text-right"><dt className="text-muted-foreground sm:sr-only">{closed?'Real al cierre':'Estimado al cierre'}</dt><dd className="mt-0.5 font-semibold tabular-nums text-sm">{row.estimate===null?'—':(closed?actual:integer).format(row.estimate)+' '+row.unit}</dd></div>
          </dl>
        </li>)}
      </ul>
    </div>
    {!closed&&!historical&&<p className="text-xs text-muted-foreground">Escenario si se mantiene el ritmo: {model.remainingDays} días después del corte. No es una meta ni un pronóstico aprobado.</p>}
    <p className="text-xs text-muted-foreground">Minas: acumulado informado por día calendario. Planta: exige ambos turnos secos verificados en cada día del corte. No se combinan extracción y tratamiento.</p>
  </section>;
}
