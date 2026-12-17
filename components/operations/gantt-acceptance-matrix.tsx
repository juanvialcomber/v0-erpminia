'use client';

import {useState} from 'react';
import Link from 'next/link';
import {areaAcceptanceCapability,pilotAcceptanceGuides,type PilotArea,type PilotOpeningSummary} from '@/lib/gerencia/gantt-pilot-acceptance.mjs';
import type {GanttUnit} from '@/lib/gerencia/gantt-progress';
import {acceptanceStates,buildAcceptanceFollowup,type AcceptanceState} from '@/lib/gerencia/gantt-acceptance-followup.mjs';

export type AcceptanceSummary={unit_key:string;decision:string;reviewer_name:string;created_at:string;comment:string;evidence_reference:string|null};
const labels:Record<AcceptanceState,string>={
  accepted:'Aceptada con respaldo',
  missing:'Aceptación sin respaldo',
  changes:'Correcciones solicitadas',
  pending:'Sin decisión registrada',
  unavailable:'Historial no verificable',
};
const filters:Record<AcceptanceState,string>={
  accepted:'Aceptadas',
  missing:'Sin respaldo',
  changes:'Con correcciones',
  pending:'Sin decisión',
  unavailable:'No verificables',
};
const nextSteps:Partial<Record<AcceptanceState,string>>={
  changes:'Revisar las correcciones solicitadas.',
  missing:'Verificar el respaldo del visto bueno.',
  pending:'Consultar el área para preparar la revisión.',
};

function PilotEvidence({unit,openingSummary,capability}:{unit:PilotArea;openingSummary?:PilotOpeningSummary|null;capability:ReturnType<typeof areaAcceptanceCapability>}) {
  const guide=pilotAcceptanceGuides[unit];
  return <details className="mt-2 rounded-md bg-muted/40 p-2 text-xs">
    <summary className="cursor-pointer font-medium">{guide.stage} · evidencia para preparar</summary>
    <div className="mt-2 space-y-2">
      {unit==='bodega' && <p className="text-muted-foreground">{openingSummary?.state==='available'
        ? `${openingSummary.count} ${openingSummary.count===1?'material con apertura respaldada':'materiales con apertura respaldada'} en Central. No confirma recepciones ni entregas.`
        : 'No hay un conteo de aperturas verificable para esta consulta.'}</p>}
      <p>{guide.action}</p>
      <p className="text-muted-foreground">{guide.evidence}</p>
      {capability==='not_enabled' && <p className="font-medium">La aceptación formal del área aún no está habilitada en el Gantt.</p>}
      {capability==='read_only' && <p className="font-medium">Tu cuenta puede consultar el respaldo, pero no registrar el visto bueno.</p>}
      <Link href={guide.href} className="inline-block font-medium text-primary underline underline-offset-4" prefetch={false}>{guide.link}</Link>
    </div>
  </details>;
}

export function GanttAcceptanceMatrix({units,latest,reviewable,enabled=null,bodegaPilot,day}:{units:GanttUnit[];latest:AcceptanceSummary[]|null;reviewable:string[];enabled?:string[]|null;bodegaPilot?:PilotOpeningSummary|null;day?:string|null}){
  const [filter,setFilter]=useState<AcceptanceState|'all'>('all');
  const {rows,counts,day:verifiedDay,pastPlanEnd}=buildAcceptanceFollowup(units,latest,day);
  const list=filter==='all'?rows:rows.filter(row=>row.state===filter);
  const options:(AcceptanceState|'all')[]=['all',...acceptanceStates.filter(state=>latest!==null?state!=='unavailable'||counts.unavailable>0:state==='unavailable')];
  const rowsShown=filter==='all'||options.includes(filter)?list:rows;
  return <section className="min-w-0 rounded-lg border bg-card" aria-label="Aceptación operacional por área">
    <div className="flex flex-wrap justify-between gap-3 border-b p-4">
      <div><h2 className="text-lg font-semibold">Aceptación operacional por área</h2><p className="mt-1 text-xs text-muted-foreground">Decisiones registradas, no porcentajes de desarrollo ni cierre de compromisos.</p></div>
      <div className="text-sm font-medium">{latest?counts.accepted+' / '+units.length+' con respaldo':'N/D'}</div>
    </div>
    {!latest?<p role="alert" className="px-4 pt-3 text-sm text-destructive">No se pudo verificar el historial de las áreas. No se clasifican como pendientes.</p>:
     verifiedDay&&pastPlanEnd!==null?<p className="px-4 pt-3 text-xs text-muted-foreground">Seguimiento con fin planificado superado: {pastPlanEnd} {pastPlanEnd===1?'área identificada':'áreas identificadas'} · Jornada Chile <time dateTime={verifiedDay}>{verifiedDay}</time>.</p>:
     <p className="px-4 pt-3 text-xs text-muted-foreground">Sin jornada verificada para comparar fechas planificadas.</p>}
    <div role="group" aria-label="Filtrar por estado de aceptación" className="flex flex-wrap gap-2 p-4">
      {options.map(value=><button type="button" key={value} className="min-h-9 rounded-md bg-muted px-3 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={value===filter||value==='all'&&!options.includes(filter)} onClick={()=>setFilter(value)}>
        {value==='all'?'Todas':filters[value]} · {value==='all'?units.length:counts[value]}
      </button>)}
    </div>
    <div className="divide-y border-t">{rowsShown.map(({unit,review,state,due,pastPlanEnd})=><article className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-start" key={unit.key}>
      <div><a className="font-medium text-primary underline underline-offset-4" href={'#area-'+unit.key}>{unit.name}</a><p className="text-xs text-muted-foreground">Fin planificado · {due?<time dateTime={due}>{due}</time>:'N/D'}</p>{pastPlanEnd&&<span className="text-xs font-medium text-amber-700 dark:text-amber-300">Fin planificado superado</span>}</div>
      <div className="min-w-0 space-y-1">
        <span className={'inline-block rounded-md bg-muted px-2 py-1 text-xs '+(state==='accepted'?'text-emerald-700 dark:text-emerald-300':state==='changes'||state==='missing'?'text-amber-700 dark:text-amber-300':'text-muted-foreground')}>{labels[state]}</span>
        {nextSteps[state]&&<p className="text-xs">{nextSteps[state]}</p>}
        {Object.hasOwn(pilotAcceptanceGuides,unit.key) && <PilotEvidence unit={unit.key as PilotArea} openingSummary={bodegaPilot} capability={areaAcceptanceCapability(unit.key,enabled,reviewable)}/>}
        {review&&<><p className="break-words text-xs">{review.reviewer_name} · {review.created_at.slice(0,10)}</p>{review.evidence_reference?.trim()&&<p className="break-words text-xs text-muted-foreground">Respaldo: {review.evidence_reference}</p>}</>}
      </div>
      <a className="text-xs underline underline-offset-4" href={'#area-'+unit.key}>{reviewable.includes(unit.key)?'Revisar área':'Ver detalle'}</a>
    </article>)}</div>
    {!rowsShown.length&&<p className="p-4 text-sm text-muted-foreground">No hay áreas en esta selección.</p>}
  </section>;
}
