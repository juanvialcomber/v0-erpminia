import {executiveRiskTargets,type ExecutiveRisk} from '@/lib/gerencia/gantt-executive-risk.mjs';

const signals=[
  ['today','Atender hoy'],['overdue','Vencidos'],['upcoming','Alertas tempranas'],
  ['persistent','Persistentes'],['recurring','Indicadores recurrentes'],
] as const;
const areaNames:Record<string,string>={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};
const link=(key:keyof typeof executiveRiskTargets)=>'#'+executiveRiskTargets[key];

export function GanttExecutiveRisk({overview,onOpenOverdue}:{overview:ExecutiveRisk;onOpenOverdue?:()=>void}){
  const {day,activeCount,total,areas,recurrence}=overview;
  return <section className="space-y-3 border-b bg-muted/25 p-4" aria-label="Resumen ejecutivo de riesgos Gantt">
    <div>
      <p className="text-xs text-muted-foreground">Corte Chile · <time dateTime={day}>{day}</time></p>
      <h3 className="text-base font-semibold">Riesgos Gantt para Gerencia</h3>
      <p className="mt-1 text-sm"><strong>{total.commitments} de {activeCount}</strong> compromisos activos con señales de riesgo.</p>
      <p className="mt-1 text-xs text-muted-foreground">Un compromiso puede aparecer en varias tarjetas, pero sólo cuenta una vez en el total. La vista cubre compromisos registrados, no toda la operación.</p>
    </div>
    <nav className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5" aria-label="Ir al detalle de riesgos">
      {signals.map(([key,label])=><a className="min-w-0 rounded-md bg-card p-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2" key={key} href={link(key)} onClick={key==='overdue'?onOpenOverdue:undefined}>
        <span className="break-words text-xs text-muted-foreground">{label}</span>
        <strong className={'block text-lg tabular-nums '+(key==='today'&&total[key]?'text-red-800 dark:text-red-200':'')}>{total[key]}</strong>
        <span className="text-xs text-primary underline underline-offset-2">Ver detalle</span>
      </a>)}
    </nav>
    <p className="text-xs text-muted-foreground">Los indicadores recurrentes son históricos: últimos {recurrence.days} días, desde <time dateTime={recurrence.from}>{recurrence.from}</time> · {recurrence.trackedDays} {recurrence.trackedDays===1?'jornada registrada':'jornadas registradas'}. No se suman al total de compromisos.</p>
    {areas.length===0&&<p className="text-sm text-muted-foreground">{activeCount?'No hay señales en los compromisos registrados ni indicadores recurrentes en este período.':'No hay compromisos activos ni indicadores recurrentes registrados en este período.'}</p>}
    {areas.length>0&&<details className="rounded-md bg-card px-3 py-2">
      <summary className="w-fit cursor-pointer text-sm font-medium">Ver por área ({areas.length})</summary>
      <ul className="mt-2 divide-y" aria-label="Áreas con señales o recurrencia">
        {areas.map(row=><li key={row.key} className="grid min-w-0 gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_2fr]">
          <div><p className="break-words text-sm font-medium">{areaNames[row.key]??row.key}</p>
            <p className="text-xs text-muted-foreground">{row.commitments} {row.commitments===1?'compromiso activo con señales':'compromisos activos con señales'}</p></div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
            {signals.map(([key,label])=><div key={key}><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{row[key]}</dd></div>)}
          </dl>
        </li>)}
      </ul>
    </details>}
  </section>;
}
