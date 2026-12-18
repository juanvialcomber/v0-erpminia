'use client';

import { useRef, useState, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowRight, ChevronDown, FileSpreadsheet, Search, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { investmentAccumulationLabels, summarizeInvestmentAccumulations } from '@/lib/project-control/daniel-investment-accumulation.mjs';
import type { PortfolioProject, ReconciliationData, ReconciliationRow } from '@/lib/project-control/daniel-reconciliation';

export type Proposal = { projectId: string; centerId: string; note: string };
type Filter = 'all' | 'mixed_rows' | 'candidate' | 'pending';
const field = 'min-h-11 w-full rounded-md bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary';
const control = 'rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary';
const micro = 'text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground';
const warning = 'bg-amber-100 text-amber-950 dark:bg-amber-400/15 dark:text-amber-200';
const filters: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'Todas' }, { key: 'mixed_rows', label: 'Fórmulas observadas' },
  { key: 'candidate', label: 'Con candidato' }, { key: 'pending', label: 'Sin candidato' },
];
const hasCandidate = (row: ReconciliationRow) => Boolean(row.center || row.projectCandidates.length);
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const hasDraft = (item?: Proposal) => Boolean(item && (item.projectId || item.centerId || item.note.trim()));

function Detail({ title, reference, children }: { title: string; reference: string; children: ReactNode }) {
  return <section aria-label="Detalle seleccionado" className="min-w-0 space-y-4 rounded-xl bg-muted/55 p-4 sm:p-5">
    <header className="min-w-0 space-y-1">
      <p className={micro+' break-words'}>{reference}</p>
      <h3 className="break-words font-heading text-lg font-medium leading-snug">{title}</h3>
    </header>
    {children}
  </section>;
}

function InvestmentDetail({ row, data, draft, update }: {
  row: ReconciliationRow; data: ReconciliationData; draft?: Proposal; update: (patch: Partial<Proposal>) => void;
}) {
  const mixed = row.accumulation.status === 'mixed_rows';
  return <Detail title={row.label??'Partida sin evidencia'} reference={'Excel · '+row.cell}>
    <div className={cn('rounded-md px-3 py-3', mixed?warning:'bg-background/65')}>
      <p className="text-xs font-semibold">{investmentAccumulationLabels[row.accumulation.status]}</p>
      <p className="mt-1 break-words font-mono text-xs">{row.accumulation.cell}{row.accumulation.range?' · '+row.accumulation.range:''}</p>
      <p className="mt-1 text-xs leading-5">{mixed?'Revisa el rango en Excel antes de usar ese acumulado.':'El rango no valida el monto ni su imputación.'}</p>
    </div>
    <dl className="space-y-3 text-xs leading-5">
      <div><dt className={micro}>Centro de costo</dt><dd className="mt-1 break-words">{row.center?<>{row.center.code} · {row.center.name}<span className="block text-muted-foreground">{row.center.reason}</span></>:'Sin centro candidato identificado.'}</dd></div>
      <div><dt className={micro}>Proyecto MOTIL</dt><dd className="mt-1 break-words">{row.projectCandidates.length?row.projectCandidates.map(p=>p.name).join('; ')+' · Candidatos por nombre, sin confirmar.':'Sin coincidencia nominal en la cartera consultada.'}</dd></div>
    </dl>
    {row.label?<details className="rounded-md bg-card p-3">
      <summary className={cn(control,'cursor-pointer text-sm font-medium')}>Preparar propuesta{hasDraft(draft)?' · Borrador local':''}</summary>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1 text-xs">Proyecto existente
          <select className={field} value={draft?.projectId??''} onChange={e=>update({projectId:e.target.value})}><option value="">Sin seleccionar</option>{data.projects.map(item=><option key={item.id} value={item.id}>{item.project_name}</option>)}</select>
        </label>
        <label className="grid gap-1 text-xs">Centro de costo
          <select className={field} value={draft?.centerId??''} onChange={e=>update({centerId:e.target.value})}><option value="">Sin seleccionar</option>{data.centers.map(item=><option key={item.id} value={item.id}>{item.cost_center_code} · {item.name}</option>)}</select>
        </label>
        <label className="grid gap-1 text-xs">Observación
          <textarea className={field+' min-h-20 resize-y'} value={draft?.note??''} maxLength={500} onChange={e=>update({note:e.target.value})}/>
        </label>
        <p className="text-xs leading-5 text-muted-foreground">No se guarda en MOTIL. Exporta el CSV antes de salir.</p>
      </div>
    </details>:null}
  </Detail>;
}

function ProjectDetail({ project, data }: { project: PortfolioProject; data: ReconciliationData }) {
  const candidates = data.rows.filter(row=>row.projectCandidates.some(item=>item.id===project.id));
  const contracts = data.contractEvidence.filter(link=>link.projectId===project.id);
  return <Detail title={project.project_name} reference={project.requesting_area}>
    <div>
      <p className={micro}>Partidas del Excel</p>
      <p className="mt-1 break-words text-sm">{candidates.length?candidates.map(row=>row.cell+' · '+row.label).join('; '):data.source.status==='available'?'Sin coincidencia nominal en el Excel consultado.':'El Excel está incompleto; no se puede concluir si hay coincidencia.'}</p>
    </div>
    <div>
      <p className={micro}>Contratos registrados · {project.contract_count}</p>
      {contracts.length?<ul className="mt-2 space-y-1.5">{contracts.map(item=><li key={item.contractId} className="break-words rounded-md bg-card px-3 py-2 text-xs leading-5">
        <span className="block font-medium">{item.contractNumber??'Sin número verificado'}</span>{item.title??'Identidad no disponible'}
        {item.reference?<span className="block text-muted-foreground">{item.reference}</span>:null}
      </li>)}</ul>:<p className="mt-1 text-xs">No hay respaldo contractual en la consulta.</p>}
      {!data.contractEvidenceComplete?<p className="mt-2 text-xs text-muted-foreground">Cobertura contractual parcial. Un vínculo no listado no significa que no exista.</p>:null}
    </div>
    <p className="text-xs leading-5 text-muted-foreground">Un contrato del proyecto no acredita el vínculo con una partida del Excel.</p>
  </Detail>;
}

export function ProjectInvestmentReview({ data, proposals, onProposal, onDownload }: {
  data: ReconciliationData; proposals: Record<number,Proposal>;
  onProposal: (row:number, patch:Partial<Proposal>) => void; onDownload: () => void;
}) {
  const [view,setView] = useState<'investments'|'projects'>('investments');
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<Filter>('all');
  const [selected,setSelected] = useState<string|null>(null);
  const reviewTitle=useRef<HTMLHeadingElement>(null);
  const count = summarizeInvestmentAccumulations(data.rows.map(row=>row.accumulation));
  const proposed = data.rows.filter(row=>row.label&&hasDraft(proposals[row.row])).length;
  const q = normalize(query.trim());
  const matches = (...values:(string|null|undefined)[])=>!q||values.some(value=>value!=null&&normalize(value).includes(q));
  const investmentView = view==='investments';
  const rows = investmentView?data.rows.filter(row=>{
    const passes = filter==='all'||(filter==='mixed_rows'?row.accumulation.status==='mixed_rows':(filter==='candidate')===hasCandidate(row));
    return passes&&matches(row.label,row.cell,row.accumulation.cell,row.center?.code,row.center?.name);
  }):[];
  const projects = investmentView?[]:data.projects.filter(project=>matches(project.project_name,project.requesting_area));
  const entries = investmentView?rows.map(row=>({
    id:row.cell, name:row.label??'Partida sin evidencia', meta:row.cell, tag:investmentAccumulationLabels[row.accumulation.status],
    warning:row.accumulation.status==='mixed_rows', draft:hasDraft(proposals[row.row]),
    detail:()=> <InvestmentDetail key={row.cell} row={row} data={data} draft={proposals[row.row]} update={patch=>onProposal(row.row,patch)}/>,
  })):projects.map(project=>({
    id:project.id, name:project.project_name, meta:project.requesting_area, tag:project.contract_count===1?'1 contrato':project.contract_count+' contratos',
    warning:false, draft:false, detail:()=> <ProjectDetail key={project.id} project={project} data={data}/>,
  }));
  const active = entries.find(entry=>entry.id===selected)??entries[0];
  const selectView = (value:typeof view) => {setView(value);setQuery('');setSelected(null);};
  const selectFilter = (value:Filter) => {setFilter(value);setSelected(null);};
  const showExcelAlerts = () => {
    selectView('investments');
    selectFilter('mixed_rows');
    reviewTitle.current?.focus({preventScroll:true});
    if(window.matchMedia('(max-width: 767px)').matches) reviewTitle.current?.scrollIntoView({block:'start'});
  };
  const metrics = [
    { label:'Partidas con evidencia', value:data.rows.filter(row=>row.label).length+'/'+data.rows.length },
    { label:'Proyectos consultados', value:data.projects.length },
    { label:'Partidas con centro candidato', value:data.rows.filter(row=>row.center).length },
    { label:'Partidas con proyecto candidato', value:data.rows.filter(row=>row.projectCandidates.length).length },
  ];
  return <section aria-label="Cotejo de proyectos e inversiones" className="space-y-4">
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-muted sm:grid-cols-4">
      {metrics.map(item=><div key={item.label} className="flex min-w-0 flex-col-reverse justify-end gap-1 bg-card px-3 py-2.5 sm:px-5 sm:py-4">
        <dt className="text-[11px] leading-4 text-muted-foreground sm:text-xs sm:leading-5">{item.label}</dt>
        <dd className="font-heading text-2xl font-medium tabular-nums sm:text-3xl">{item.value}</dd>
      </div>)}
    </dl>
    {count.mixed_rows>0?<div className={cn(warning,'flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5')}>
      <div className="flex min-w-0 items-start gap-3"><TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true"/>
        <div><p className="text-sm font-semibold">{count.mixed_rows} {count.mixed_rows===1?'fórmula suma otra fila':'fórmulas suman otra fila'}</p>
          <p className="mt-1 text-xs leading-5">Son alertas de rango, no diferencias contables validadas.</p></div>
      </div>
      <Button type="button" variant="ghost" className="h-11 self-start bg-amber-950/10 text-amber-950 hover:bg-amber-950/15 hover:text-amber-950 dark:bg-amber-100/10 dark:text-amber-100 dark:hover:bg-amber-100/15 dark:hover:text-amber-100 sm:self-auto"
        onClick={showExcelAlerts}>Revisar fórmulas <ArrowRight aria-hidden="true"/></Button>
    </div>:null}
    {!data.portfolioComplete||data.source.status!=='available'?<p role="alert" className="rounded-md bg-muted p-3 text-sm">Cobertura incompleta. No interpretes registros ausentes como inexistentes.</p>:null}
    <div className="space-y-3 rounded-xl bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 ref={reviewTitle} tabIndex={-1} className="scroll-mt-20 rounded-sm pl-1 font-heading text-base font-medium focus-visible:outline-2 focus-visible:outline-primary">Bandeja de revisión</h2>
        <Button type="button" variant="ghost" className="min-h-11 bg-muted/65" disabled={!proposed} onClick={onDownload}>
          <ArrowDownToLine aria-hidden="true"/> Exportar CSV{proposed?' ('+proposed+')':''}
        </Button>
      </div>
      <div className="grid gap-3 md:grid-cols-[auto_minmax(13rem,1fr)] md:items-center">
        <div role="group" aria-label="Vista del maestro" className="grid grid-cols-2 rounded-lg bg-muted/70 p-1 md:inline-grid">
          {(['investments','projects'] as const).map(value=><button type="button" key={value} aria-pressed={view===value} onClick={()=>selectView(value)}
            className={cn(control,'min-h-11 px-3 text-sm font-medium',view===value?'bg-card text-foreground':'text-muted-foreground hover:text-foreground')}>
            {value==='investments'?'Partidas Excel':'Proyectos MOTIL'}
          </button>)}
        </div>
        <label className="flex min-w-0 items-center gap-2 rounded-md bg-muted/60 px-3 focus-within:ring-2 focus-within:ring-primary md:justify-self-end md:w-full md:max-w-72">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
          <span className="sr-only">{investmentView?'Buscar partida o celda':'Buscar proyecto o área'}</span>
          <input className="h-11 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground" type="search" value={query}
            placeholder={investmentView?'Buscar partida o celda':'Buscar proyecto o área'} onChange={event=>setQuery(event.target.value)}/>
        </label>
      </div>
      {investmentView?<div role="group" aria-label="Filtrar partidas" className="flex flex-wrap gap-1.5">
        {filters.map(item=><button type="button" key={item.key} aria-pressed={filter===item.key} onClick={()=>selectFilter(item.key)}
          className={cn(control,'min-h-11 px-3 text-xs font-medium',filter===item.key?'bg-primary/15 text-foreground':'text-muted-foreground hover:bg-muted hover:text-foreground')}>{item.label}</button>)}
      </div>:null}
      <p aria-live="polite" className="px-1 text-xs text-muted-foreground">{entries.length} de {investmentView?data.rows.length:data.projects.length} {investmentView?'partidas':'proyectos'}</p>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0 overflow-hidden rounded-lg bg-muted/30 lg:max-h-[34rem] lg:overflow-y-auto">
          {entries.length?<ul className="space-y-px p-1.5">
            {entries.map(entry=><li key={entry.id}><button type="button" aria-expanded={selected===entry.id} onClick={()=>setSelected(current=>current===entry.id?null:entry.id)}
              className={cn(control,'grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 px-3 py-2.5 text-left',selected===entry.id?'bg-primary/12':active?.id===entry.id?'bg-card hover:bg-primary/8':'hover:bg-card')}>
              <span className="min-w-0"><span className="block break-words text-[11px] leading-4 text-muted-foreground">{entry.meta}{entry.draft?' · Borrador local':''}</span>
                <span className="block break-words text-sm font-medium leading-snug">{entry.name}</span></span>
              <ChevronDown aria-hidden="true" className={cn('size-4 text-muted-foreground lg:-rotate-90',selected===entry.id&&'rotate-180')}/>
              <span className={cn('col-span-2 w-fit rounded-sm px-1.5 py-0.5 text-[11px] leading-4',entry.warning?warning:'bg-muted text-muted-foreground')}>{entry.tag}</span>
            </button>
            {selected===entry.id?<div className="pb-2 pt-1 lg:hidden">{entry.detail()}</div>:null}
            </li>)}
          </ul>:<p className="px-4 py-8 text-sm text-muted-foreground">No hay {investmentView?'partidas':'proyectos'} en esta búsqueda.</p>}
        </div>
        <div className="hidden min-w-0 lg:block">{active?.detail()??<p className="rounded-xl bg-muted/55 p-4 text-sm text-muted-foreground">Selecciona un registro para ver su respaldo.</p>}</div>
      </div>
    </div>
    <details className="rounded-xl bg-muted/40 px-4 py-3.5">
      <summary className={cn(control,'cursor-pointer text-sm font-medium')}><span className="inline-flex items-center gap-2 align-middle"><FileSpreadsheet className="size-4 text-muted-foreground" aria-hidden="true"/> Fuentes y cobertura</span></summary>
      <div className="mt-3 space-y-2 text-xs leading-5 text-muted-foreground">
        <p className="break-words">{data.source.filename} · {data.source.sheet}</p>
        <p>{count.same_row} rangos en la misma fila · {count.missing} sin acumulado · {count.not_verifiable} no verificables. La revisión no acredita inversión ejecutada ni imputación.</p>
        {data.sources.length?<ul className="space-y-1">{data.sources.map((source,i)=><li key={i} className="break-words">{source.filename} · {source.kind} · {source.state}{source.cutoff?' · Corte '+source.cutoff:''}</li>)}</ul>:null}
        <p>No se han verificado activos, responsables ni imputaciones contables por partida.</p>
      </div>
    </details>
  </section>;
}
