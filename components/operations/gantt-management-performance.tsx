'use client';

import {managementSnapshotCsv} from '@/lib/gerencia/gantt-management-export.mjs';
import {filterGanttOverdueQueue,overdueCountsByAssignee,workloadOwnerLabels} from '@/lib/gerencia/gantt-workload.mjs';
import {GanttExecutiveRisk} from './gantt-executive-risk';
import {executiveRiskTargets,type ExecutiveRisk} from '@/lib/gerencia/gantt-executive-risk.mjs';
import {GanttRecurringExceptions} from './gantt-recurring-exceptions';
import type {RecurrencePeriod} from '@/lib/gerencia/gantt-recurring-exceptions.mjs';
import {GanttPersistentEscalation} from './gantt-persistent-escalation';
import type {PersistentEscalation} from '@/lib/gerencia/gantt-persistent-escalation.mjs';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {useSearchParams} from 'next/navigation';
import {filterManagementFollowupItems,followupSignals,ganttFollowupAreas,ganttFollowupHref,ganttFollowupRequest} from '@/lib/gerencia/general-management-followup.mjs';
import useSWR from 'swr';
import {GanttEarlyWarning} from './gantt-early-warning';
import {GanttCorrectivePriority} from './gantt-corrective-priority';
import {GanttDocumentPicker,ganttDocumentHref,type GanttDocument} from './gantt-document-picker';
import {weeklyPerformanceCsv,type ManagementPerformance,type ModuleMetrics,type Metrics} from '@/lib/gerencia/gantt-management-performance.mjs';

const button='min-h-10 rounded-md border px-3 text-sm font-medium disabled:opacity-50';
const field='min-w-0 w-full rounded-md border bg-background p-2 text-sm';
const status:Record<string,string>={open:'Pendiente',in_progress:'En curso',blocked:'Bloqueado',done:'Terminado'};
const level={critical:'Crítico',management:'Gerencia',followup:'Seguimiento'};
const tone={critical:'border-red-500/40 text-red-700 dark:text-red-300',management:'border-amber-500/40 text-amber-700 dark:text-amber-300',followup:'text-muted-foreground'};
const area:Record<string,string>={mantenimiento:'Mantenimiento',bodega:'Bodega',rrhh:'RRHH',hse:'HSE',legal:'Legal'};

type PerformanceResponse=ManagementPerformance&{persistentEscalations?:PersistentEscalation[];recurringExceptions?:RecurrencePeriod[];executiveRisk?:ExecutiveRisk};

async function load(url:string):Promise<PerformanceResponse|null>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  if(response.status===403)return null;
  const body=await response.json();
  if(!response.ok)throw new Error(body.error||'No se pudo cargar el desempeño.');
  return body;
}
function downloadCsv(csv:string,name:string){
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function Rate({metrics}:{metrics:Metrics}){
  return <div className="min-w-24"><div className="font-semibold tabular-nums">{metrics.rate===null?'N/D':metrics.rate+'%'}</div>
    {metrics.rate!==null&&<div role="progressbar" aria-label="Cumplimiento de plazos" aria-valuenow={metrics.rate} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:metrics.rate+'%'}}/></div>}
  </div>;
}
function ModuleGrid({rows,verified}:{rows:ModuleMetrics[];verified:boolean}){
  return <div className="divide-y rounded-md border">{rows.map(row=><div key={row.key} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1.25fr)_1fr_1fr_1fr_1fr] sm:items-center">
    <h4 className="text-sm font-medium">{row.name}</h4><div className="grid grid-cols-2 gap-2 sm:contents">
      <div><p className="text-xs text-muted-foreground">En plazo / exigibles</p><p className="text-sm font-medium tabular-nums">{row.onTime} / {row.due}</p></div>
      <div><p className="text-xs text-muted-foreground">Cumplimiento</p><Rate metrics={row}/></div>
      <div><p className="text-xs text-muted-foreground">Vencidos</p><p className={'text-sm font-medium tabular-nums '+(row.overdue?'text-red-700 dark:text-red-300':'')}>{row.overdue}</p></div>
      <div><p className="text-xs text-muted-foreground">Verificados / terminados</p><p className="text-sm font-medium tabular-nums">{verified?row.verified:'N/D'} / {row.completed}</p></div></div>
  </div>)}</div>;
}
export function GanttManagementPerformance(){
  const params=useSearchParams();
  const focus=ganttFollowupRequest(params);
  const target=focus?ganttFollowupHref(focus.area,focus.signal).split('#')[1]:null;
  const focusKey=focus?focus.area+':'+focus.signal:'';
  const visitedFocus=useRef('');
  const clearParams=new URLSearchParams(params.toString());
  clearParams.delete('seguimientoArea');clearParams.delete('seguimientoEstado');
  const clearedHref='/dashboard/gerencia/avance-gantt'+(clearParams.size?'?'+clearParams.toString():'')+(target?'#'+target:'');
  const {data,error,isLoading,isValidating,mutate}=useSWR('/api/gerencia/gantt-performance',load,{revalidateOnFocus:true});
  const [weekIndex,setWeekIndex]=useState(0);
  const [selected,setSelected]=useState('');
  const [evidence,setEvidence]=useState('');
  const [selectedDocument,setSelectedDocument]=useState<GanttDocument|null>(null);
  const [note,setNote]=useState('');
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState('');
  const [failure,setFailure]=useState('');
  const [queueScope,setQueueScope]=useState('all');
  const [queueOwnerId,setQueueOwnerId]=useState<string|null>(null);
  const overduePanel=useRef<HTMLDivElement>(null);
  const [showVerified,setShowVerified]=useState(false);
  const [queueLimit,setQueueLimit]=useState(10);
  const [closureLimit,setClosureLimit]=useState(10);
  const readyForFocus=Boolean(data);
  useEffect(()=>{
    if(!focusKey){visitedFocus.current='';return;}
    if(!target||!readyForFocus||visitedFocus.current===focusKey)return;
    const frame=requestAnimationFrame(()=>{
      const node=document.getElementById(target);
      if(!node)return;
      visitedFocus.current=focusKey;
      node.focus({preventScroll:true});
      node.scrollIntoView({block:'start'});
    });
    return ()=>cancelAnimationFrame(frame);
  },[target,focusKey,readyForFocus]);
  if(data===null)return null;
  const week=data?.weeks[weekIndex]??data?.weeks[0];
  const closure=data?.closures.find(c=>c.id===selected);
  const queue=filterGanttOverdueQueue(filterManagementFollowupItems(data?.queue??[],focus,'overdue'),{level:queueScope,assigneeId:queueOwnerId});
  const ownerLabels=workloadOwnerLabels(data?.workload??[]);
  const overdueByOwner=overdueCountsByAssignee(data?.queue??[]);
  const closures=filterManagementFollowupItems(data?.closures.filter(c=>showVerified||!c.receipt)??[],focus,'closures');
  async function verify(e:FormEvent){
    e.preventDefault();if(!closure?.canVerify||saving)return;
    setSaving(true);setFailure('');setMessage('');
    try{
      const response=await fetch('/api/gerencia/gantt-performance',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:closure.id,closureId:closure.closureId,evidence,note,...(selectedDocument?{documentId:selectedDocument.id,documentVersion:selectedDocument.version}:{})})});
      const body=await response.json();
      if(!response.ok)throw new Error(body.error||'No se pudo registrar la verificación.');
      setMessage('Verificación registrada para este cierre.');setSelected('');setEvidence('');setSelectedDocument(null);setNote('');await mutate();
    }catch(e){setFailure(e instanceof Error?e.message:'No se pudo verificar.');}finally{setSaving(false);}
  }
  function openOwnerOverdue(id:string){
    setQueueOwnerId(id);
    setQueueScope('all');
    setQueueLimit(10);
    overduePanel.current?.focus({preventScroll:true});
    overduePanel.current?.scrollIntoView({block:'start'});
  }
  function clearOwnerOverdue(){
    setQueueOwnerId(null);
    setQueueScope('all');
    setQueueLimit(10);
    overduePanel.current?.focus({preventScroll:true});
  }
  function exportWeek(){
    if(!week||!data)return;
    downloadCsv(weeklyPerformanceCsv(week,data.verificationAvailable),'motil-gestion-semanal-'+week.start+'.csv');
  }
  const snapshotCsv=data&&!error?managementSnapshotCsv(data):null;
  return <section className="min-w-0 rounded-lg border bg-card" aria-label="Desempeño de compromisos">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
      <div><h2 className="text-lg font-semibold">Desempeño de compromisos</h2><p className="mt-1 text-xs text-muted-foreground">{data?'Corte Chile · '+data.day:'Consulta del historial de gestión'}</p></div>
      <button className={button} disabled={isValidating} onClick={()=>void mutate()}>{isValidating?'Actualizando…':'Actualizar'}</button>
    </div>
    {isLoading&&!data&&<p role="status" className="p-4 text-sm text-muted-foreground">Cargando historial…</p>}
    {error&&<p role="alert" className="p-4 text-sm text-destructive">{error.message} No se muestran indicadores incompletos.</p>}
    {data&&!error&&<>
      {focus&&<div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 p-3 text-sm" role="status">
        <span><strong>{ganttFollowupAreas[focus.area]}</strong> · {followupSignals[focus.signal]}. El filtro se aplica solo a ese detalle; el resumen total no cambia.</span>
        <Link href={clearedHref} prefetch={false} className="font-medium text-primary underline underline-offset-4">Quitar filtro de Gerencia</Link>
      </div>}
      {data.executiveRisk&&<GanttExecutiveRisk overview={data.executiveRisk} onOpenOverdue={clearOwnerOverdue}/>}
      {snapshotCsv&&<div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <p className="text-xs text-muted-foreground">Semana en curso, riesgos al corte y cobertura documental. Sin nombres ni datos de origen.</p>
        <button type="button" className={button} disabled={isValidating} onClick={()=>downloadCsv(snapshotCsv,'motil-resumen-gestion-'+data.day+'.csv')}>Exportar resumen de gestión CSV</button>
      </div>}
      <div className="grid grid-cols-2 gap-3 p-4 lg:grid-cols-4">
        {[['Cumplimiento en plazo',data.summary.rate===null?'N/D':data.summary.rate+'%',data.summary.onTime+' de '+data.summary.due+' exigibles'],['Compromisos vencidos',data.summary.overdue,data.queue.filter(c=>c.level==='critical').length+' críticos'],['Terminados',data.summary.completed,'Resultado informado'],['Cierres verificados',data.verificationAvailable?data.summary.verified:'N/D','Revisión independiente'],['Cobertura documental',data.documentCoverage?.rate==null?'N/D':data.documentCoverage.rate+'%',data.documentCoverage?data.documentCoverage.checked+' de '+data.documentCoverage.eligible+' cierres con selector disponible':'Verificación no disponible']].map(([title,value,detail])=><div key={title} className="min-w-0 rounded-md border p-3"><p className="text-xs text-muted-foreground">{title}</p><p className="my-1 text-2xl font-semibold tabular-nums">{value}</p><p className="text-xs text-muted-foreground">{detail}</p></div>)}
      </div>
      <p className="px-4 pb-4 text-xs text-muted-foreground">Los indicadores miden compromisos de la carta Gantt, no cumplimiento operacional completo ni avance aprobado. Las fechas límite de hoy aún no son exigibles. La cobertura documental sólo cuenta archivos comprobados al verificar; no incluye referencias manuales ni documentos anteriores sin comprobación.</p>
      {Array.isArray(data.correctivePriority)&&<div id={executiveRiskTargets.today} className="scroll-mt-24" tabIndex={-1}><GanttCorrectivePriority key={focusKey} items={filterManagementFollowupItems(data.correctivePriority,focus,'active')}/></div>}
      {Array.isArray(data.riskQueue)&&<div id={executiveRiskTargets.upcoming} className="scroll-mt-24" tabIndex={-1}><GanttEarlyWarning items={data.riskQueue}/></div>}
      <div ref={overduePanel} id={executiveRiskTargets.overdue} aria-label="Cola de compromisos vencidos" role="region" className="scroll-mt-24 space-y-3 border-t p-4" tabIndex={-1}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Escalamiento por vencimiento</h3><a className="text-sm text-primary underline underline-offset-4" href="/dashboard/acciones">Gestionar acciones</a></div>
        <p className="text-xs text-muted-foreground">Crítico: 7+ días o prioridad urgente. Gerencia: 3+ días o prioridad alta. Seguimiento: demás vencidos. La cola no envía avisos externos.</p>
        {queueOwnerId!==null&&<div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="status">Responsable: {ownerLabels.get(queueOwnerId)??'No disponible'} · {queue.length} en esta selección</p>
          <button type="button" className={button} onClick={clearOwnerOverdue}>Quitar filtro de responsable</button>
        </div>}
        <div className="flex flex-wrap gap-2">{[['all','Todos'],['critical','Crítico'],['management','Gerencia'],['followup','Seguimiento']].map(([key,label])=><button key={key} className={button+' aria-pressed:bg-primary aria-pressed:text-primary-foreground'} aria-pressed={queueScope===key} onClick={()=>{setQueueScope(key);setQueueLimit(10);}}>{label}</button>)}</div>
        {queue.length?<div className="divide-y rounded-md border">{queue.slice(0,queueLimit).map(item=><article key={item.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto]"><div><h4 className="break-words text-sm font-medium">{item.title}</h4><p className="mt-1 break-words text-xs text-muted-foreground">{item.assignee} · {status[item.status]??item.status} · Vence {item.dueDate}</p></div><div className="flex flex-wrap items-center gap-2 sm:justify-end"><span className={'rounded border px-2 py-1 text-xs '+tone[item.level]}>{level[item.level]}</span><span className="text-sm font-semibold tabular-nums">{item.days} d</span></div></article>)}</div>:<p className="text-sm text-muted-foreground">Sin compromisos vencidos en esta selección.</p>}
        {queue.length>queueLimit&&<button className={button} onClick={()=>setQueueLimit(n=>n+10)}>Mostrar más ({queue.length-queueLimit})</button>}
      </div>
      {Array.isArray(data.persistentEscalations)&&<div id={executiveRiskTargets.persistent} className="scroll-mt-24" tabIndex={-1}><GanttPersistentEscalation items={data.persistentEscalations}/></div>}
      {Array.isArray(data.recurringExceptions)&&<div id={executiveRiskTargets.recurring} className="scroll-mt-24" tabIndex={-1}><GanttRecurringExceptions periods={data.recurringExceptions}/></div>}
      <div className="space-y-3 border-t p-4">
        <h3 className="font-semibold">Carga por responsable</h3>
        <p className="text-xs text-muted-foreground">Compromisos Gantt asignados, no horas trabajadas ni evaluación individual.</p>
        {(data.workload??[]).length?<div className="divide-y rounded-md border">{data.workload.map(row=><article key={row.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_1fr_1fr_1fr_1fr] sm:items-center"><h4 className="break-words text-sm font-medium">{ownerLabels.get(row.id)}</h4><div className="grid grid-cols-2 gap-2 sm:contents">{[[row.active,'Activos'],[row.overdue,'Vencidos'],[row.dueToday,'Vencen hoy'],[row.blocked,'Bloqueados']].map(([n,label])=><div key={label}>
          <p className="text-xs text-muted-foreground">{label}</p>
          {label==='Vencidos'&&row.overdue>0&&row.overdue===overdueByOwner.get(row.id)?
            <button type="button" className="min-h-9 min-w-9 rounded text-left font-semibold tabular-nums text-primary underline underline-offset-4" aria-label={'Ver vencidos de '+ownerLabels.get(row.id)} onClick={()=>openOwnerOverdue(row.id)}>{n}</button>:
            <p className="font-semibold tabular-nums">{n}</p>}
        </div>)}</div></article>)}</div>:<p className="text-sm text-muted-foreground">Sin responsables con compromisos registrados.</p>}
      </div>
      <div className="space-y-3 border-t p-4">
        <h3 className="font-semibold">Cumplimiento histórico por módulo</h3>
        <div className="flex flex-wrap items-end justify-between gap-3"><label className="grid min-w-0 gap-1 text-xs font-medium">Semana de vencimiento<select className={field} value={weekIndex} onChange={e=>setWeekIndex(Number(e.target.value))}>{data.weeks.map((w,i)=><option value={i} key={w.start}>{w.start} – {w.end}{i===0?' (en curso)':''}</option>)}</select></label><button className={button} onClick={exportWeek}>Exportar informe semanal CSV</button></div>
        {week&&<><p className="text-xs text-muted-foreground">Corte {week.cutoff} · {week.summary.due} compromisos exigibles en la semana. Cohortes según fecha límite; estado reconstruido desde el historial al corte.</p><ModuleGrid rows={week.modules} verified={data.verificationAvailable}/></>}
        <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium">Ver evolución de 8 semanas</summary><div className="mt-3 space-y-2">{data.weeks.map(w=><div key={w.start} className="grid grid-cols-[minmax(0,1fr)_minmax(80px,1fr)] items-center gap-3 text-xs"><span>{w.start} · {w.summary.onTime}/{w.summary.due}</span><Rate metrics={w.summary}/></div>)}</div></details>
      </div>
      <div id="gantt-closure-detail" tabIndex={-1} className="scroll-mt-24 space-y-3 border-t p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Verificación de acciones correctivas</h3>{focus?.signal!=='closures'&&<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={showVerified} onChange={e=>{setShowVerified(e.target.checked);setClosureLimit(10);}}/> Incluir verificados</label>}</div>
        {!data.verificationAvailable&&<p className="rounded border border-amber-500/40 p-3 text-sm">El registro de verificaciones aún no está habilitado. Los cierres informados no se consideran verificados.</p>}
        {message&&<p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{message}</p>}{failure&&<p role="alert" className="text-sm text-destructive">{failure}</p>}
        {!closures.length&&<p className="text-sm text-muted-foreground">No hay cierres en esta selección.</p>}
        <div className="grid gap-2">{closures.slice(0,closureLimit).map(item=><article key={item.id} className="min-w-0 space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap justify-between gap-2"><h4 className="break-words text-sm font-medium">{item.title}</h4><span className={'rounded border px-2 py-1 text-xs '+(item.receipt?'text-emerald-700 dark:text-emerald-300':'text-amber-700 dark:text-amber-300')}>{item.receipt?'Verificado':data.verificationAvailable?'Pendiente de revisión':'Sin verificación disponible'}</span></div>
          <p className="text-xs text-muted-foreground">{area[item.module]} · {item.assignee} · Terminado {item.closedOn}</p>
          <p className="break-words text-sm">{item.note||'Sin resultado informado'}</p>
          {item.receipt?<div className="space-y-1 rounded border bg-muted/20 p-2 text-xs"><p className="font-medium">{item.receipt.kind==='storage-checked'?'Archivo comprobado al verificar':item.receipt.kind==='legacy-document'?'Documento registrado sin comprobación de archivo':'Referencia manual'}</p>
          {item.receipt.reference&&<p className="break-words">Respaldo: {item.receipt.reference}</p>}
          {item.receipt.document&&<a className="inline-block text-primary underline" target="_blank" rel="noopener noreferrer" href={ganttDocumentHref(item.id,{closureId:item.closureId})}>Abrir versión verificada{item.receipt.document.version?' (v'+item.receipt.document.version+')':''}</a>}<p className="break-words">Conclusión: {item.receipt.note}</p></div>:item.canVerify?<button className={button} disabled={saving} onClick={()=>{setSelected(item.id);setEvidence('');setSelectedDocument(null);setNote('');setMessage('');setFailure('');}}>Verificar cierre</button>:data.verificationAvailable?<p className="text-xs text-muted-foreground">Requiere un administrador independiente y un resultado documentado.</p>:null}
          {selected===item.id&&item.canVerify&&<form className="grid gap-3 rounded-md border bg-muted/20 p-3" onSubmit={verify}>
            <GanttDocumentPicker key={item.id+':'+item.closureId} commitmentId={item.id} selected={selectedDocument} onSelect={setSelectedDocument} disabled={saving}/>
            <label className="grid gap-1 text-xs font-medium">{selectedDocument?'Comentario de respaldo (opcional)':'Referencia manual de respaldo'}<input className={field} required={!selectedDocument} minLength={selectedDocument?undefined:5} maxLength={selectedDocument?650:1000} value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder={selectedDocument?'Qué parte del documento respalda el cierre':'Documento, folio o enlace revisado'}/></label>
            <label className="grid gap-1 text-xs font-medium">Conclusión de verificación<textarea className={field} required minLength={10} maxLength={2000} rows={3} value={note} onChange={e=>setNote(e.target.value)} placeholder="Qué se comprobó y cuál fue el resultado"/></label>
            <div className="flex flex-wrap gap-2"><button className={button+' bg-primary text-primary-foreground'} disabled={saving||(!selectedDocument&&evidence.trim().length<5)||note.trim().length<10}>{saving?'Guardando…':'Confirmar verificación'}</button><button type="button" className={button} disabled={saving} onClick={()=>setSelected('')}>Cancelar</button></div>
          </form>}
        </article>)}</div>
        {closures.length>closureLimit&&<button className={button} onClick={()=>setClosureLimit(n=>n+10)}>Mostrar más ({closures.length-closureLimit})</button>}
      </div>
    </>}
  </section>;
}
