'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { StatePanel } from '@/components/ui/state-panel';
import { LAB_QUEUES, type LabReviewData, type LabReviewRow } from '@/lib/production/laboratory-review.mjs';

const labels:Record<string,string>={
 validate_against_canonical_by_grain:'Cotejar por grano exacto',review_cross_group_versions:'Versiones entre grupos',
 await_newer_canonical_cutoff:'Esperar corte canónico',review_document_sample_date:'Fecha de muestra',
 review_excel_formula_errors:'Errores de fórmula',review_column_alignment:'Alineación de columnas',other:'Sin clasificación',
 planta_turno:'Planta / turno',cancha_o_chancado:'Cancha o chancado',concentrado_muestra:'Concentrado / muestra',layout_unresolved:'Estructura sin resolver',
};
const comparisonLabels:Record<string,string>={
 no_canonical_counterpart:'Sin contraparte en la fuente canónica disponible',
 canonical_unavailable:'Consulta canónica no disponible',
 ambiguous_canonical_counterpart:'Más de una contraparte canónica; revisar identidad',
 canonical_value_pending:'Contraparte exacta; valor o validación pendiente',
 compare_exact_grain:'Contraparte exacta disponible para cotejo manual',
 grain_or_unit_unconfirmed:'No hay cruce válido: confirmar grano y unidad',
 identity_unresolved:'Identidad o grano no verificado',
 gate_mismatch:'Control de importación no coincidente; revisar',
 not_priority:'Resolver condición de esta cola antes de cotejar',
};
const n=(value:number)=>value.toLocaleString('es-CL');
const sourceValue=(value:string|null|undefined)=>value==null||value===''?'No informado':value;
const date=(value:string|null)=>value?value.split('-').reverse().join('/'):'Sin fecha respaldada';
const fetcher=async(url:string):Promise<LabReviewData>=>{
 const response=await fetch(url,{credentials:'include',cache:'no-store'});
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data)throw Error(data?.error||'No se pudo verificar la cola de ensayes.');
 return data;
};

function RowDetails({row}:{row:LabReviewRow}){
 const {comparison}=row;
 return <div className="space-y-3 border-t bg-muted/20 p-3 text-sm">
   <dl className="grid gap-2 sm:grid-cols-2">
     <div><dt className="text-xs text-muted-foreground">Identidad de fuente</dt><dd className="break-all">Mensaje {row.messageId} · Adjunto {row.attachmentId} · Tabla {row.tableIndex+1}, fila {row.rowIndex+1}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Fecha documental / envío</dt><dd>{date(row.documentDate)} / {date(row.sentDate)}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Corte canónico de referencia</dt><dd>{date(row.cutoffDate)}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Medida reportada / contexto</dt><dd>{sourceValue(row.measurementKind)} · {sourceValue(row.sampleContext)}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Valor original literal</dt><dd className="font-medium break-all">{sourceValue(row.originalValue)}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Versiones de contenido</dt><dd>{row.matchingRows===null?'No verificadas':n(row.matchingRows)+' fila(s) con contenido coincidente'}{row.fingerprint?<span className="block break-all text-xs text-muted-foreground">Huella: {row.fingerprint}</span>:null}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Control de importación</dt><dd>{row.gateConsistent?'Coincide con la fila exacta':'No coincidente'} · {sourceValue(row.gateAction)}{row.gateDateResolution?<span className="block text-xs">Fecha: {row.gateDateResolution}</span>:null}</dd></div>
   </dl>
   <div className="rounded-md border bg-background p-3">
     <p className="font-medium">{comparisonLabels[comparison.state]||'Cotejo no verificado'}</p>
     {comparison.canonical?<dl className="mt-2 grid gap-2 sm:grid-cols-2">
       <div><dt className="text-xs text-muted-foreground">Día y turno exactos</dt><dd>{date(comparison.canonical.date)} · {sourceValue(comparison.canonical.shift)}</dd></div>
       <div><dt className="text-xs text-muted-foreground">Cabeza canónica</dt><dd>{comparison.canonical.headGrade===null?'Sin valor':comparison.canonical.headGrade.toLocaleString('es-CL')+' %'} · {sourceValue(comparison.canonical.state)}</dd></div>
       <div><dt className="text-xs text-muted-foreground">Fuente canónica</dt><dd className="break-words">{sourceValue(comparison.canonical.sourceFile)}{comparison.canonical.sourceRow!==null?' · fila '+comparison.canonical.sourceRow:''}</dd></div>
       <div><dt className="text-xs text-muted-foreground">Diferencia observada (puntos porcentuales)</dt><dd>{comparison.delta===null?'No comparable':comparison.delta.toLocaleString('es-CL',{maximumFractionDigits:6})}</dd></div>
     </dl>:null}
     {comparison.state==='no_canonical_counterpart'?<p className="mt-1 text-xs text-muted-foreground">No existe coincidencia por fecha y turno exactos en la fuente consultada. No equivale a ley cero ni demuestra ausencia de un ensayo fuera de esa base.</p>:null}
     {comparison.state==='grain_or_unit_unconfirmed'?<p className="mt-1 text-xs text-muted-foreground">No se compara cancha/chancado o concentrado con ley cabeza de turno sin una identidad y unidad respaldadas.</p>:null}
   </div>
   {row.cells.length?<details className="text-sm"><summary className="cursor-pointer font-medium">Celdas originales · {n(row.cells.length)}</summary>
     <dl className="mt-2 grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2">
       {row.cells.map(cell=><div className="min-w-0 bg-background p-2" key={cell.column}><dt className="text-xs text-muted-foreground break-words">{cell.header||'Columna '+cell.column}</dt><dd className="break-all">{sourceValue(cell.value)}</dd></div>)}
     </dl>
   </details>:null}
   <p className="text-xs text-muted-foreground">Solo revisión documental; ningún valor se incorpora al registro oficial desde esta cola.</p>
 </div>;
}

export function LaboratoryReviewQueue(){
 const [queue,setQueue]=useState(LAB_QUEUES[0]);
 const [family,setFamily]=useState('all');
 const [page,setPage]=useState(1);
 const [expanded,setExpanded]=useState<string|null>(null);
 const key='/api/produccion/quimica?review=laboratory&queue='+encodeURIComponent(queue)+'&family='+encodeURIComponent(family)+'&page='+page;
 const {data,error,isLoading,mutate,isValidating}=useSWR<LabReviewData>(key,fetcher,{revalidateOnFocus:false,refreshInterval:0});
 const filterQueue=(value:string)=>{setQueue(value);setPage(1);setExpanded(null)};
 const filterFamily=(value:string)=>{setFamily(value);setPage(1);setExpanded(null)};
 const step=(next:number)=>{setPage(next);setExpanded(null)};
 return <section className="space-y-4" aria-label="Cola de conciliación de ensayes">
  <header className="flex flex-wrap items-start justify-between gap-3">
   <div><h2 className="text-xl font-semibold tracking-tight">Conciliación de ensayes</h2><p className="text-sm text-muted-foreground">Primero los candidatos con grano exacto. Ninguna conciliación automática ni importación a la base oficial.</p></div>
   <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={isLoading||isValidating} onClick={()=>void mutate()}>Actualizar</Button>
  </header>
  {isLoading?<StatePanel tone="loading" title="Verificando fuentes de laboratorio"/>:error?<StatePanel tone="error" title="No se pudo verificar la cola" description={error.message} actions={<Button type="button" onClick={()=>void mutate()}>Reintentar</Button>}/>:!data?.sourceAvailable?<StatePanel tone="warning" title="Fuentes no disponibles" description="No hay grupos de origen habilitados y verificables para esta vista. No se muestran cifras como cero."/>:<>
   <div className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3" aria-label="Resumen de conciliación">
    <div className="bg-card p-3"><p className="text-xs text-muted-foreground">Filas para revisar</p><p className="text-2xl font-semibold">{n(data.summary.rows)}</p><p className="text-xs">{n(data.summary.approved)} habilitadas para importación según controles</p></div>
    <div className="bg-card p-3"><p className="text-xs text-muted-foreground">Hechos estructurados</p><p className="text-2xl font-semibold">{n(data.summary.structuredCandidates)}</p><p className="text-xs">{n(data.summary.structuredValidated)} validados · denominador independiente</p></div>
    <div className="bg-card p-3"><p className="text-xs text-muted-foreground">Cotejo por grano</p><p className="text-2xl font-semibold">{n(data.queues.find(q=>q.key===LAB_QUEUES[0])?.count??0)}</p><p className="text-xs">Prioridad documental, no ensayes conciliados</p></div>
   </div>
   {!data.canonicalAvailable?<p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">No se pudo verificar la fuente canónica. Candidatos visibles, cotejo pendiente; no se declara falta de coincidencias.</p>:null}
   {data.summary.gateMismatch>0?<p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm">{n(data.summary.gateMismatch)} filas sin control de importación exacto; quedan retenidas para revisión.</p>:null}
   <div className="flex flex-wrap gap-2" aria-label="Filtrar cola de revisión">
     <Button type="button" size="sm" className="min-h-11" variant={queue==='all'?'default':'outline'} aria-pressed={queue==='all'} onClick={()=>filterQueue('all')}>Todas ({n(data.summary.rows)})</Button>
     {data.queues.filter(q=>q.key!=='other'||q.count>0).map(q=><Button type="button" key={q.key} size="sm" className="min-h-11" variant={queue===q.key?'default':'outline'} aria-pressed={queue===q.key} onClick={()=>filterQueue(q.key)}>{labels[q.key]||q.key} ({n(q.count)})</Button>)}
   </div>
   <label className="flex flex-wrap items-center gap-2 text-sm">Grano de origen
     <select value={family} onChange={e=>filterFamily(e.target.value)} className="h-10 rounded-md border border-input bg-background px-3">
      <option value="all">Todos los granos</option>{data.families.filter(f=>f.count>0||f.key===family).map(f=><option value={f.key} key={f.key}>{labels[f.key]||f.key} ({n(f.count)})</option>)}
     </select>
   </label>
   {!data.rows.length?<StatePanel title="Sin candidatos para este filtro" description="No hay filas verificadas en la cola y grano seleccionados. No implica ausencia de ensayes fuera de esta fuente." className="min-h-0 py-5"/>:
    <div className="divide-y overflow-hidden rounded-lg border bg-card" aria-label="Candidatos de laboratorio">
     {data.rows.map(row=><article key={row.key} className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3 p-3">
       <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{labels[row.sourceFamily]||row.sourceFamily} · {date(row.documentDate)}</p>
        <p className="text-sm text-muted-foreground">{row.sourceArea==='plant'?'Planta':'Mina'} · Mensaje {row.messageId} · tabla {row.tableIndex+1}, fila {row.rowIndex+1}{row.sampleContext?' · '+row.sampleContext:''}</p>
        <div className="flex flex-wrap gap-1">
         <Badge variant="outline">{labels[row.queue]||row.queue}</Badge>
         {row.flags.formula?<Badge variant="destructive">Error de fórmula</Badge>:null}
         {row.flags.structure?<Badge variant="outline">Estructura</Badge>:null}
         {row.flags.dateGap?<Badge variant="outline">Fecha pendiente</Badge>:null}
         {!row.approved?<Badge variant="secondary">No aprobado</Badge>:null}
        </div>
        <p className="text-sm break-words">Valor reportado: <strong>{sourceValue(row.reportedValue)}</strong> · <span data-comparison-state={row.comparison.state}>{comparisonLabels[row.comparison.state]||'No verificado'}</span></p>
       </div>
       <div className="flex shrink-0 flex-wrap items-center gap-2">
        {row.evidenceHref?<Button asChild variant="outline" size="sm" className="min-h-11"><a href={row.evidenceHref} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Original</a></Button>:<span className="text-xs text-muted-foreground">Original no disponible</span>}
        <Button type="button" size="sm" className="min-h-11" variant="ghost" aria-expanded={expanded===row.key} onClick={()=>setExpanded(expanded===row.key?null:row.key)}>{expanded===row.key?'Ocultar':'Revisar'}</Button>
       </div>
      </div>
      {expanded===row.key?<RowDetails row={row}/>:null}
     </article>)}
    </div>}
   {data.filteredCount>0?<div className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Paginación de candidatos">
    <Button type="button" size="sm" className="min-h-11" variant="outline" disabled={data.page===1||isValidating} onClick={()=>step(data.page-1)}>Anterior</Button>
    <span aria-live="polite">{n((data.page-1)*data.pageSize+1)}–{n(Math.min(data.page*data.pageSize,data.filteredCount))} de {n(data.filteredCount)}</span>
    <Button type="button" size="sm" className="min-h-11" variant="outline" disabled={data.page>=data.pages||isValidating} onClick={()=>step(data.page+1)}>Siguiente</Button>
   </div>:null}
  </>}
 </section>;
}
