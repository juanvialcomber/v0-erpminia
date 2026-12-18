'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ReconciliationData } from '@/lib/project-control/daniel-reconciliation';
import { investmentAccumulationLabels, summarizeInvestmentAccumulations } from '@/lib/project-control/daniel-investment-accumulation.mjs';
import { BUDGET_HEADERS, previewBudgetRows, type BudgetPreview } from '@/lib/project-control/daniel-budget-preview';

type Sheet = Record<string, unknown> & {'!ref'?:string};
type XlsxModule = {
  read(data:ArrayBuffer, options:Record<string,unknown>): {Sheets:Record<string,Sheet>};
  utils:{
    book_new():unknown;
    aoa_to_sheet(rows:unknown[][]):unknown;
    book_append_sheet(workbook:unknown, sheet:unknown, name:string):void;
    decode_range(ref:string):{s:{r:number;c:number};e:{r:number;c:number}};
    sheet_to_json<T>(sheet:Sheet,options:Record<string,unknown>):T[];
  };
  writeFile(workbook:unknown, name:string):void;
};
const field = 'min-h-10 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm';
const money = (value: string) => '$ ' + BigInt(value).toLocaleString('es-CL');
type Proposal = {projectId:string;centerId:string;note:string};
const emptyProposal: Proposal = {projectId:'',centerId:'',note:''};

function csvCell(value: string) {
  // Guard all human/source text against formula execution in spreadsheet viewers.
  const safe = /^[\s]*[=+@\-\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"','""') + '"';
}

function downloadReview(data: ReconciliationData, proposals: Record<number,Proposal>) {
  const rows = [['Fuente','Hoja','Celda','Partida informada','Celda acumulado','Rango acumulado','Estado acumulado','ID proyecto propuesto','Proyecto propuesto','ID centro propuesto','Centro de costo propuesto','Observación','Estado']];
  for (const row of data.rows) {
    const draft = proposals[row.row];
    if (!row.label || !draft || !draft.projectId && !draft.centerId && !draft.note.trim()) continue;
    const project = data.projects.find(item=>item.id===draft.projectId);
    const center = data.centers.find(item=>item.id===draft.centerId);
    rows.push([data.source.filename,data.source.sheet,row.cell,row.label,row.accumulation.cell,row.accumulation.range??'',investmentAccumulationLabels[row.accumulation.status],project?.id ?? '',project?.project_name ?? '',center?.id ?? '',center?.cost_center_code ?? '',draft.note,'Propuesta sin confirmar']);
  }
  const blob = new Blob(['\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href=url;
  anchor.download='motil-propuestas-conciliacion-daniel.csv';
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function BudgetImportPreview({year,data}:{year:number;data:ReconciliationData}) {
  const [result,setResult]=useState<BudgetPreview|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const sequence=useRef(0);
  async function template() {
    try {
      const XLSX=(await import('xlsx')) as unknown as XlsxModule;
      const workbook=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([[...BUDGET_HEADERS]]),'Presupuesto');
      XLSX.writeFile(workbook,'MOTIL-plantilla-presupuesto-'+year+'.xlsx');
    } catch {setError('No se pudo generar la plantilla.');}
  }
  async function inspect(file:File|undefined) {
    const attempt=++sequence.current;
    setResult(null);setError('');setBusy(false);
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)||file.size>2*1024*1024) {
      setError('Selecciona un archivo XLSX de hasta 2 MB.');return;
    }
    setBusy(true);
    try {
      const XLSX=(await import('xlsx')) as unknown as XlsxModule;
      const workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellFormula:true});
      const sheet=workbook.Sheets.Presupuesto;
      if (!sheet?.['!ref']) throw new Error('Falta la hoja Presupuesto.');
      const range=XLSX.utils.decode_range(sheet['!ref']);
      if (range.s.r!==0||range.s.c!==0||range.e.r>500||range.e.c!==3) throw new Error('Usa las cuatro columnas de la plantilla y hasta 500 partidas.');
      const formulas=Object.keys(sheet).filter(cell=>{
        const value=sheet[cell];
        return !cell.startsWith('!')&&typeof value==='object'&&value!==null&&('f' in value||'F' in value);
      });
      const rows=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,raw:true,blankrows:true,defval:null});
      const preview=previewBudgetRows(rows,year,data.centers,formulas);
      if (sequence.current===attempt) setResult(preview);
    } catch (cause) {
      if (sequence.current===attempt) setError(cause instanceof Error?cause.message:'No se pudo leer el Excel.');
    } finally {if(sequence.current===attempt)setBusy(false);}
  }
  return <details className="rounded-md bg-muted/30 px-3 py-3">
    <summary className="cursor-pointer text-sm font-medium">Presupuesto {year} · validar plantilla Excel</summary>
    <div className="mt-3 space-y-3">
      <p className="text-xs text-muted-foreground">{data.budget.approvedVersion===null?'No hay versión aprobada para este año.':'Versión aprobada '+data.budget.approvedVersion+'.'} La vista previa no crea ni aprueba una versión. El informe de inversiones no es un presupuesto.</p>
      {data.budget.registeredSources.length ? <p className="break-words text-xs text-muted-foreground">Documentos con nombre de presupuesto registrados: {data.budget.registeredSources.map(item=>item.filename).join(', ')}. Verificar documento y aprobación.</p> : <p className="text-xs text-muted-foreground">No se localizaron archivos de presupuesto por nombre en el registro de fuentes.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <Button type="button" variant="outline" size="sm" onClick={()=>void template()}>Descargar plantilla XLSX</Button>
        <label className="grid min-w-0 flex-1 gap-1 text-xs">Archivo de presupuesto
          <input type="file" accept=".xlsx" className="max-w-full text-sm" onChange={event=>void inspect(event.currentTarget.files?.[0])}/>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Usa el código del centro como texto, monto entero en CLP, año {year} y referencia documental. No se aceptan fórmulas ni dos partidas del mismo centro.</p>
      {busy?<p role="status" className="text-sm">Validando archivo local…</p>:null}
      {error?<p role="alert" className="text-sm text-destructive">{error}</p>:null}
      {result?<div className="space-y-2">
        <p className="text-sm font-medium">{result.errors.length?'Corregir antes de preparar el presupuesto':'Plantilla válida para revisión'} · {result.lines.length} partidas válidas</p>
        {result.totalClp!==null?<p className="text-sm">Total informado: {money(result.totalClp)} (no aprobado)</p>:null}
        {result.errors.length?<ul className="max-h-48 list-disc overflow-y-auto pl-5 text-xs text-destructive">{result.errors.map((issue,i)=><li key={i}>{issue}</li>)}</ul>:null}
        {result.lines.length?<div className="max-h-64 overflow-auto"><table className="w-full text-left text-xs"><thead><tr><th className="p-2">Centro</th><th className="p-2 text-right">Monto CLP</th></tr></thead><tbody>{result.lines.map(line=><tr key={line.row}><td className="break-words p-2">{line.code} · {line.center}</td><td className="p-2 text-right tabular-nums">{money(line.amountClp)}</td></tr>)}</tbody></table></div>:null}
      </div>:null}
    </div>
  </details>;
}

export function DanielReconciliationPanel({year,area,workspace=false}:{year:number;area:'finance'|'engineering';workspace?:boolean}) {
  const [expanded,setExpanded]=useState(false);
  const open=workspace||expanded;
  const [view,setView]=useState<'investments'|'projects'>('investments');
  const [search,setSearch]=useState('');
  const [retry,setRetry]=useState(0);
  const [result,setResult]=useState<{data?:ReconciliationData;error?:number}|null>(null);
  const [filter,setFilter]=useState<'all'|'candidate'|'pending'|'mixed_rows'>('all');
  const [proposals,setProposals]=useState<Record<number,Proposal>>({});
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    let active=true;
    fetch('/api/project-control/portfolio?reconciliation=1&year='+year,{credentials:'include',cache:'no-store',signal:controller.signal})
      .then(async response=>{
        if(!active)return;
        if(!response.ok){setResult({error:response.status});return;}
        const data:ReconciliationData=await response.json();
        if(!Array.isArray(data.rows)||!Array.isArray(data.projects)||!Array.isArray(data.centers)||!Array.isArray(data.sources)||!Array.isArray(data.contractEvidence)||!data.source||!data.budget||data.rows.some(row=>!row.accumulation||!Object.hasOwn(investmentAccumulationLabels,row.accumulation.status)))throw new Error('Respuesta inválida');
        if(active)setResult({data});
      }).catch(()=>{if(active)setResult({error:503});});
    return ()=>{active=false;controller.abort();};
  },[open,retry,year]);
  const data=result?.data;
  function update(row:number,patch:Partial<Proposal>) {
    setProposals(current=>({...current,[row]:{...(current[row]??emptyProposal),...patch}}));
  }
  const candidate=(row:ReconciliationData['rows'][number])=>Boolean(row.center||row.projectCandidates.length);
  const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const query=normalize(search.trim());
  const matches=(...values:(string|null|undefined)[])=>!query||values.some(value=>value!=null&&normalize(value).includes(query));
  const filtered=data?.rows.filter(row=>(filter==='all'||(filter==='mixed_rows'?row.accumulation.status==='mixed_rows':(filter==='candidate')===candidate(row)))&&(!workspace||matches(row.label,row.cell,row.accumulation.cell,row.center?.code,row.center?.name)))??[];
  const accumulations=data?summarizeInvestmentAccumulations(data.rows.map(row=>row.accumulation)):null;
  const proposed=data?.rows.filter(row=>row.label&&proposals[row.row]&&(proposals[row.row].projectId||proposals[row.row].centerId||proposals[row.row].note.trim())).length??0;
  const body=open?<div className="mt-3 space-y-4">
      {!result?<p role="status" className="text-sm text-muted-foreground">Consultando fuentes…</p>:result.error?<div className="space-y-2"><p role="alert" className="text-sm">{result.error===403?'No tienes acceso a esta conciliación.':'No se pudieron consultar todas las fuentes.'}</p><Button type="button" variant="outline" size="sm" onClick={()=>{setResult(null);setRetry(n=>n+1)}}>Reintentar</Button></div>:null}
      {data?<>
        <p className="text-sm text-muted-foreground">Revisa las partidas informadas en {data.source.filename}, hoja {data.source.sheet}. El listado no acredita inversión ejecutada, presupuesto, identidad de proyecto ni estado actual.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Partidas con evidencia',data.rows.filter(row=>row.label).length+'/'+data.rows.length],
            ['Partidas con centro candidato',data.rows.filter(row=>row.center).length],
            ['Partidas con proyecto candidato',data.rows.filter(row=>row.projectCandidates.length).length],
            ['Proyectos MOTIL consultados',data.projects.length],
          ].map(([label,value])=><div className="rounded-md bg-muted/50 p-3" key={label}>
            <p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
          </div>)}
        </div>
        {!data.portfolioComplete?<p role="alert" className="text-xs text-muted-foreground">Cartera parcial: no se puede concluir que falten proyectos en el universo completo.</p>:null}
        {data.source.status!=='available'?<p role="alert" className="text-sm text-destructive">Fuente incompleta o no disponible. Los datos faltantes no se reconstruyen.</p>:null}
        {workspace?<div className="flex flex-wrap items-end justify-between gap-3">
          <div role="group" aria-label="Vista del maestro" className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={view==='investments'?'secondary':'ghost'} aria-pressed={view==='investments'} onClick={()=>{setView('investments');setSearch('')}}>Partidas Excel</Button>
            <Button type="button" size="sm" variant={view==='projects'?'secondary':'ghost'} aria-pressed={view==='projects'} onClick={()=>{setView('projects');setSearch('')}}>Proyectos MOTIL</Button>
          </div>
          <label className="grid w-full gap-1 text-xs sm:w-64">{view==='investments'?'Buscar partida o celda':'Buscar proyecto o área'}
            <input className={field} value={search} onChange={event=>setSearch(event.target.value)}/>
          </label>
        </div>:null}
        {view==='projects'?<div className="space-y-3">
          <p className="text-sm text-muted-foreground">Estos proyectos existen en Ingeniería. Una partida del Excel no se convierte en proyecto por aparecer en el mismo maestro.</p>
          {data.projects.filter(project=>matches(project.project_name,project.requesting_area)).map(project=>{
            const candidates=data.rows.filter(row=>row.projectCandidates.some(item=>item.id===project.id));
            const contracts=data.contractEvidence.filter(link=>link.projectId===project.id);
            return <article key={project.id} className="space-y-2 rounded-md bg-muted/50 p-3">
              <h3 className="break-words text-sm font-medium">{project.project_name}</h3>
              <p className="break-words text-xs text-muted-foreground">{project.requesting_area} · Contratos registrados: {project.contract_count}</p>
              <p className="break-words text-xs text-muted-foreground">{candidates.length?'Partidas candidatas por nombre: '+candidates.map(row=>row.cell+' · '+row.label).join('; '):data.source.status==='available'?'Sin coincidencia nominal en el Excel consultado.':'Cobertura del Excel incompleta; no se puede concluir si hay coincidencia.'}</p>
              {contracts.length?<details>
                <summary className="cursor-pointer text-xs font-medium">Ver contratos registrados</summary>
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">{contracts.map(contract=><li key={contract.contractId} className="break-words">{contract.contractNumber??'Sin número verificado'} · {contract.title??'Identidad no disponible'}{contract.reference?' · '+contract.reference:''}</li>)}</ul>
              </details>:null}
            </article>;
          })}
          {!data.projects.some(project=>matches(project.project_name,project.requesting_area))?<p className="text-xs text-muted-foreground">No hay proyectos en esta búsqueda.</p>:null}
          {!data.contractEvidenceComplete?<p className="text-xs text-muted-foreground">Cobertura contractual parcial; un vínculo no listado no equivale a un contrato inexistente.</p>:null}
        </div>:<>
        {accumulations?<section className="space-y-2 rounded-md bg-muted px-3 py-3" aria-label="Control del acumulado Excel">
          <h4 className="text-sm font-medium">Control del acumulado Excel</h4>
          <p className="text-xs leading-5 text-muted-foreground">{accumulations.mixed_rows} {accumulations.mixed_rows===1?'fórmula suma otra fila':'fórmulas suman otra fila'} · {accumulations.same_row} en la misma fila · {accumulations.missing} sin acumulado · {accumulations.not_verifiable} no verificables.</p>
          <p className="text-xs leading-5 text-muted-foreground">Se revisa el rango de cada fórmula, no sus valores. Aunque el rango esté en la misma fila, el acumulado no acredita un costo imputado ni una inversión ejecutada.</p>
          {accumulations.mixed_rows>0?<Button type="button" variant="outline" size="sm" onClick={()=>setFilter(filter==='mixed_rows'?'all':'mixed_rows')}>{filter==='mixed_rows'?'Volver a todas las partidas':'Ver fórmulas que suman otra fila'}</Button>:null}
        </section>:null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs">Mostrar <select className="min-h-9 rounded-md border bg-background px-2" value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="all">Todas</option><option value="candidate">Con candidatos</option><option value="pending">Sin candidato</option><option value="mixed_rows">Fórmulas que suman otra fila</option></select></label>
          <Button type="button" variant="outline" size="sm" disabled={!proposed} onClick={()=>downloadReview(data,proposals)}>Exportar {proposed} propuestas CSV</Button>
        </div>
        <p className="text-xs text-muted-foreground">Las selecciones son propuestas locales, sin guardar. Exporta antes de cerrar o actualizar la vista. No crean proyectos, no imputan gastos ni vinculan contratos o activos.</p>
        <div className="divide-y">
          {filtered.length?filtered.map(row=><article key={row.row} className="space-y-2 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h4 className="min-w-0 break-words text-sm font-medium">{row.label??'Evidencia ausente o ambigua'}</h4>
              <span className="text-xs tabular-nums text-muted-foreground">{row.cell} · Por revisar</span>
            </div>
            <p className="break-words text-xs text-muted-foreground">
              Acumulado {row.accumulation.cell}: <span className={row.accumulation.status==='mixed_rows'?'font-semibold text-foreground':'font-medium'}>{investmentAccumulationLabels[row.accumulation.status]}</span>{row.accumulation.range?' · '+row.accumulation.range:''}.
            </p>
            {row.center?<p className="break-words text-xs text-muted-foreground">Centro candidato: {row.center.code} · {row.center.name} ({row.center.basis}). {row.center.reason}</p>:<p className="text-xs text-muted-foreground">Sin centro de costo candidato identificado.</p>}
            {row.projectCandidates.length?<p className="break-words text-xs text-muted-foreground">Proyecto candidato por nombre: {row.projectCandidates.map(item=>item.name).join('; ')}. Confirmar identidad.</p>:<p className="text-xs text-muted-foreground">Sin correspondencia nominal con los proyectos consultados.</p>}
            {row.label?<details><summary className="cursor-pointer text-xs font-medium">Preparar propuesta{proposals[row.row]?.projectId||proposals[row.row]?.centerId?' · en edición':''}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1 text-xs">Proyecto existente<select className={field} value={proposals[row.row]?.projectId??''} onChange={e=>update(row.row,{projectId:e.target.value})}><option value="">Sin seleccionar</option>{data.projects.map(project=><option key={project.id} value={project.id}>{project.project_name} · {project.contract_count} contratos vinculados</option>)}</select></label>
                <label className="grid min-w-0 gap-1 text-xs">Centro de costo<select className={field} value={proposals[row.row]?.centerId??''} onChange={e=>update(row.row,{centerId:e.target.value})}><option value="">Sin seleccionar</option>{data.centers.map(center=><option key={center.id} value={center.id}>{center.cost_center_code} · {center.name}</option>)}</select></label>
                <label className="grid gap-1 text-xs sm:col-span-2">Observación<textarea maxLength={500} className={field} value={proposals[row.row]?.note??''} onChange={e=>update(row.row,{note:e.target.value})} placeholder="Alcance, contrato o documento que debe verificarse"/></label>
              </div>
            </details>:null}
          </article>):<p className="py-2 text-xs text-muted-foreground">No hay partidas en este filtro.</p>}
        </div>
        {!workspace?<details><summary className="cursor-pointer text-sm font-medium">Contratos vinculados a la cartera · {data.contractEvidence.length}</summary>
          <div className="mt-2 space-y-2">
            {!data.contractEvidenceComplete?<p className="text-xs text-destructive">Cobertura contractual parcial. No interpretar registros ausentes como falta de vínculo.</p>:null}
            {data.contractEvidence.length?data.contractEvidence.map(link=><div key={link.projectId+':'+link.contractId} className="break-words text-xs">
              <p className="font-medium">{data.projects.find(project=>project.id===link.projectId)?.project_name??'Proyecto registrado'}</p>
              <p className="text-muted-foreground">{link.contractNumber??'Número sin evidencia'} · {link.title??'Identidad contractual no disponible'}</p>
              {link.reference?<p className="text-muted-foreground">{link.reference}</p>:null}
            </div>):<p className="text-xs text-muted-foreground">No hay vínculos contractuales disponibles en la cartera consultada.</p>}
            <p className="text-xs text-muted-foreground">Los vínculos pertenecen a los proyectos registrados; no se trasladan automáticamente a las partidas del Excel.</p>
          </div>
        </details>
        :null}
        </>}
        <details><summary className="cursor-pointer text-sm font-medium">Fuentes y cobertura</summary>
          <div className="mt-2 space-y-2">
          {data.sources.length?data.sources.map((source,i)=><div key={i} className="break-words text-xs"><p className="font-medium">{source.filename}</p><p className="text-muted-foreground">{source.kind} · {source.state}{source.cutoff?' · Corte '+source.cutoff:''}</p></div>):<p className="text-xs text-muted-foreground">Sin fuentes registradas en la organización.</p>}
          <p className="text-xs text-muted-foreground">Los vínculos de contratos existentes se muestran en la cartera. No se han verificado activos, responsables ni imputaciones contables por partida del Excel.</p>
          </div>
        </details>
        {!workspace&&(area==='finance'?<BudgetImportPreview year={year} data={data}/>:null)}
      </>:null}
    </div>:null;
  if(workspace)return <section aria-label="Cotejo de proyectos e inversiones">{body}</section>;
  return <details className="rounded-md bg-muted/30 px-3 py-3" onToggle={event=>{if(event.target!==event.currentTarget)return;const next=event.currentTarget.open;setExpanded(next);if(next){setResult(null);setProposals({});}}}>
    <summary className="cursor-pointer text-sm font-medium">Conciliar fuentes de Daniel y cartera</summary>
    {body}
  </details>;
}
