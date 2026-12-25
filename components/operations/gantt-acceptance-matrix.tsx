'use client';

import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import type {GanttUnit} from '@/lib/gerencia/gantt-progress';
import type {ReviewAreaEvidence} from '@/lib/gerencia/operational-review-evidence';
import {acceptanceStates,buildAcceptanceFollowup,type AcceptanceState} from '@/lib/gerencia/gantt-acceptance-followup.mjs';
import {acceptanceAgendaCsv,acceptanceAreaFromQuery,acceptanceBoardLabels,acceptanceBoardSteps,acceptancePreparation,operationalSourceState,summarizeOperationalSourceCoverage,reviewSourceLabels,acceptanceReviewCapability} from '@/lib/gerencia/gantt-acceptance-board.mjs';

export type AcceptanceSummary={unit_key:string;decision:string;reviewer_name:string;created_at:string;comment:string;evidence_reference:string|null};
type AreaRow={unit:GanttUnit;review:AcceptanceSummary|null;state:AcceptanceState;due:string|null;pastPlanEnd:boolean};
type Filter=AcceptanceState|'all'|'followup';
const filters:Record<AcceptanceState,string>={
  accepted:'Con referencia',
  missing:'Sin referencia',
  changes:'Con correcciones',
  pending:'Sin decisión',
  unavailable:'No verificables',
};
const tones:Record<AcceptanceState,string>={
  accepted:'text-emerald-800 dark:text-emerald-300',
  changes:'text-amber-800 dark:text-amber-300',
  missing:'text-amber-800 dark:text-amber-300',
  pending:'text-muted-foreground',
  unavailable:'text-muted-foreground',
};
const gateLabels={verified:'Comprobado en el plan',pending:'Pendiente en el plan',blocked:'Bloqueado en el plan'};
const date=new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeZone:'America/Santiago'});
const dateTitle=(value:string)=>Number.isFinite(Date.parse(value))?date.format(new Date(value)):'Fecha no disponible';

function AcceptanceDossier({row,reviewable,reviewMessage,source,sourceState}:{row:AreaRow;reviewable:boolean;reviewMessage:string;source?:ReviewAreaEvidence;sourceState?:string}) {
  const {unit,review,state}=row;
  const steps=unit.gates.filter(gate=>gate.key!=='acceptance');
  const prep=acceptancePreparation(unit.gates,sourceState);
  return <section id="gantt-ficha-aceptacion" tabIndex={-1} aria-label={'Ficha de '+unit.name} className="order-first scroll-mt-20 lg:order-none min-w-0 space-y-4 rounded-xl bg-muted/35 p-4 sm:p-5">
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Ficha de revisión</p>
      <h3 className="mt-1 text-xl font-semibold">{unit.name}</h3>
      <p className={'mt-1 text-sm font-medium '+tones[state]}>{acceptanceBoardLabels[state]}</p>
    </div>
    <div className="space-y-2 rounded-lg bg-background/70 p-3">
      <h4 className="font-semibold">Siguiente paso</h4>
      <p className="text-sm">{acceptanceBoardSteps[state]}</p>
      {unit.nextDelivery&&<p className="text-sm text-muted-foreground">Según el plan: {unit.nextDelivery}</p>}
      {unit.blocker&&<p className="text-xs text-muted-foreground">Bloqueo descrito en el plan: {unit.blocker}</p>}
    </div>
    <div className="space-y-2 rounded-lg bg-background/70 p-3">
      <h4 className="font-semibold">Qué falta para revisar el área</h4>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-muted-foreground">Fuente operacional</dt><dd>{prep.sourceLabel}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Preparación según el plan</dt><dd>{prep.planLabel}</dd></div>
      </dl>
      {prep.nextLabel&&<p className="text-sm"><strong>Primero por resolver:</strong> {prep.nextLabel}{prep.nextState==='blocked'?' (bloqueado en el plan)':''}.</p>}
      <p className="text-xs text-muted-foreground">{reviewMessage} Los indicadores y el estado del plan no cierran el área.</p>
    </div>
    {review&&<div className="space-y-2 rounded-lg bg-background/70 p-3">
      <h4 className="font-semibold">Última decisión registrada</h4>
      <p className="break-words text-xs text-muted-foreground">{review.reviewer_name} · {dateTitle(review.created_at)}</p>
      <p className="whitespace-pre-wrap break-words text-sm">{review.comment||'Sin comentario disponible.'}</p>
      {review.evidence_reference?.trim()&&<p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">Referencia anotada, no validada aquí: {review.evidence_reference}</p>}
    </div>}
    <details className="rounded-lg bg-background/70 p-3">
      <summary className="cursor-pointer font-medium">Requisitos técnicos del plan</summary>
      <ul className="mt-2 space-y-2 text-sm">{steps.map(gate=><li className="space-y-1" key={gate.key}>
        <p><strong>{gate.label}</strong> · {gateLabels[gate.state]}</p>
        {gate.evidence&&<p className="break-words text-xs text-muted-foreground">{gate.evidence}</p>}
      </li>)}</ul>
      <p className="mt-2 text-xs text-muted-foreground">El estado del plan no sustituye el visto bueno ni una prueba de campo.</p>
    </details>
    {source&&source.state!=='restricted'&&<div className="space-y-1 text-xs">
      <p className="text-muted-foreground">{source.note}</p>
      <a className="underline underline-offset-4" href={source.href}>Abrir el módulo de origen</a>
    </div>}
    <a className="inline-block text-sm font-medium underline underline-offset-4" href={'#area-'+unit.key}>{reviewable?'Ir a la revisión del área':'Ver tareas y antecedentes del área'}</a>
  </section>;
}

export function GanttAcceptanceMatrix({units,latest,reviewable,day,unavailableUnitKeys=[],sourceAreas=[],sourceStatuses=null,acceptanceEnabled=null}: {
  units:GanttUnit[];latest:AcceptanceSummary[]|null;reviewable:string[];day?:string|null;
  unavailableUnitKeys?:string[];sourceAreas?:ReviewAreaEvidence[];sourceStatuses?:{key:string;state:string}[]|null;acceptanceEnabled?:string[]|null;
}){
  const [filter,setFilter]=useState<Filter>('all');
  const [selected,setSelected]=useState<string|null>(null);
  const {rows,counts,day:verifiedDay,pastPlanEnd}=buildAcceptanceFollowup(units,latest,day,unavailableUnitKeys);
  const available=rows.length-counts.unavailable;
  const options:Filter[]=['all',...(available?['followup',...acceptanceStates.filter(state=>state!=='unavailable'||counts.unavailable>0)] as Filter[]:['unavailable'] as Filter[])];
  const active=options.includes(filter)?filter:'all';
  const showing=active==='all'?rows:active==='followup'?rows.filter(row=>row.state!=='accepted'):rows.filter(row=>row.state===active);
  const selectedRow=rows.find(row=>row.unit.key===selected);
  const selectedCapability=selectedRow?acceptanceReviewCapability(acceptanceEnabled,reviewable,selectedRow.unit.key):null;
  const agenda=acceptanceAgendaCsv(rows,verifiedDay,sourceStatuses);
  const sourceCoverage=summarizeOperationalSourceCoverage(units,sourceStatuses);

  useEffect(()=>{
    const params=new URLSearchParams(window.location.search);
    // Keys are stable across review refreshes. Do not change the user's selection on refresh.
    setSelected(current=>current??acceptanceAreaFromQuery(units,params.getAll('aceptacion')));
  },[units]);

  function openArea(key:string) {
    if (!units.some(unit=>unit.key===key)) return;
    setSelected(key);
    const url=new URL(window.location.href);
    url.searchParams.set('aceptacion',key);
    url.hash='aceptacion-operacional';
    window.history.replaceState(window.history.state,'',url.href);
    if (window.matchMedia('(max-width: 1023px)').matches) window.requestAnimationFrame(()=>{
      const dossier=document.getElementById('gantt-ficha-aceptacion');
      dossier?.focus({preventScroll:true});
      dossier?.scrollIntoView({block:'start'});
    });
  }
  function downloadAgenda() {
    if (!agenda||!verifiedDay) return;
    const url=URL.createObjectURL(new Blob([agenda],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;
    link.download='MOTIL-Aceptacion-'+verifiedDay+'.csv';
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <section id="aceptacion-operacional" className="scroll-mt-20 min-w-0 space-y-4 rounded-xl bg-card p-4 sm:p-5" aria-labelledby="gantt-title-aceptacion">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Gerencia · Seguimiento por área</p>
        <h2 id="gantt-title-aceptacion" className="mt-1 text-xl font-semibold">Mesa de aceptación operacional</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Separa la decisión registrada del respaldo que falta. Una referencia anotada no es un documento verificado.</p>
      </div>
      <Button type="button" variant="outline" onClick={downloadAgenda} disabled={!agenda}>Descargar agenda CSV</Button>
    </header>
    {!available?<p role="alert" className="text-sm text-destructive">No se pudo verificar el historial de las áreas. No se clasifican como pendientes.</p>:
      counts.unavailable>0?<p role="status" className="rounded-lg bg-muted/45 p-3 text-sm">{counts.unavailable} de {rows.length} áreas no verificables. El resto conserva su estado registrado.</p>:null}
    <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      <div className="rounded-lg bg-muted/35 p-3"><dt className="text-xs text-muted-foreground">Cobertura del historial</dt><dd className="mt-1 text-lg font-semibold">{available} / {rows.length}</dd></div>
      <div className="rounded-lg bg-muted/35 p-3"><dt className="text-xs text-muted-foreground">Áreas con indicadores</dt><dd className="mt-1 text-lg font-semibold">{sourceCoverage?`${sourceCoverage.available+sourceCoverage.partial} / ${sourceCoverage.total}`:'N/D'}</dd></div>
      <div className="rounded-lg bg-muted/35 p-3"><dt className="text-xs text-muted-foreground">Aceptaciones con referencia</dt><dd className="mt-1 text-lg font-semibold">{available?counts.accepted:'N/D'}</dd></div>
      <div className="rounded-lg bg-muted/35 p-3"><dt className="text-xs text-muted-foreground">Seguimientos con fin planificado superado</dt><dd className="mt-1 text-lg font-semibold">{pastPlanEnd??'N/D'}</dd></div>
    </dl>
    {sourceCoverage?<p className="text-xs text-muted-foreground">Fuentes: {sourceCoverage.available} disponibles, {sourceCoverage.partial} parciales, {sourceCoverage.missing} sin registros, {sourceCoverage.conflict} con inconsistencias, {sourceCoverage.restricted} restringidas, {sourceCoverage.unavailable} no disponibles y {sourceCoverage.unknown} sin integrar. No equivalen a áreas aceptadas.</p>:<p role="status" className="text-xs text-muted-foreground">No se recibió una lectura de fuentes operacionales. La cobertura no se informa como cero.</p>}
    <p className="text-xs text-muted-foreground">{verifiedDay?<>Jornada Chile: <time dateTime={verifiedDay}>{verifiedDay}</time>.</>:'Sin jornada verificada para comparar fechas planificadas.'}{' '}La agenda incluye las {rows.length} áreas sin nombres, comentarios ni referencias textuales.</p>
    <div role="group" aria-label="Filtrar por estado de aceptación" className="flex flex-wrap gap-2">
      {options.map(value=><button type="button" key={value} className="min-h-10 rounded-md bg-muted px-3 text-xs aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={value===active} onClick={()=>setFilter(value)}>
        {value==='all'?'Todas':value==='followup'?'Con seguimiento':filters[value]} · {value==='all'?rows.length:value==='followup'?rows.length-counts.accepted:counts[value]}
      </button>)}
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,.92fr)_minmax(0,1.08fr)]">
      <ul className="space-y-2" aria-label="Áreas Gantt">
        {showing.map(row=><li key={row.unit.key}>
          <button type="button" className="grid w-full min-w-0 gap-1 rounded-lg bg-muted/30 p-3 text-left hover:bg-muted/65 aria-pressed:bg-primary/10" aria-controls="gantt-ficha-aceptacion" aria-pressed={selected===row.unit.key} onClick={()=>openArea(row.unit.key)}>
            <span className="font-medium">{row.unit.name}</span>
            <span className={'text-xs '+tones[row.state]}>{acceptanceBoardLabels[row.state]}</span>
            <span className="text-xs text-muted-foreground">{reviewSourceLabels[operationalSourceState(sourceStatuses,row.unit.key)]}</span>
            {row.pastPlanEnd&&<span className="text-xs text-muted-foreground">Fin planificado superado · <time dateTime={row.due??undefined}>{row.due}</time></span>}
          </button>
        </li>)}
        {!showing.length&&<li className="py-3 text-sm text-muted-foreground">No hay áreas en esta selección.</li>}
      </ul>
      {selectedRow?<AcceptanceDossier row={selectedRow} reviewable={selectedCapability?.canReview===true} reviewMessage={selectedCapability?.label??'No se pudo comprobar la habilitación de revisión.'} source={sourceAreas.find(area=>area.key===selectedRow.unit.key)} sourceState={operationalSourceState(sourceStatuses,selectedRow.unit.key)}/>:
        <p id="gantt-ficha-aceptacion" className="rounded-xl bg-muted/35 p-4 text-sm text-muted-foreground">Selecciona un área para ver su última decisión y el siguiente paso.</p>}
    </div>
  </section>;
}
