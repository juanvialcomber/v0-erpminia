'use client';
import {useState,useEffect,useRef,type FormEvent} from 'react';
import useSWR,{mutate as refreshCache} from 'swr';
import {GanttExceptionSourceRecords} from './gantt-exception-source-records';
import type {GanttCreationEvidence} from '@/lib/gerencia/gantt-creation-evidence.mjs';
import {readGanttExceptionOrigin} from '@/lib/gerencia/gantt-exception-origin.mjs';
import {detectOperationalExceptions,exceptionCsv,exceptionReference} from '@/lib/gerencia/operational-exceptions.mjs';
import type {ReviewEvidence} from '@/lib/gerencia/operational-review-evidence';
type Assignment={id:string;title:string;assignee_profile_id:string;source_reference:string;due_date:string|null;status:string;resolution_note:string|null;updated_at:string;creationEvidence?:GanttCreationEvidence|null};
type Roster={assignees:{id:string;full_name:string;codes:string[]}[];items:Assignment[];total:number;captureAvailable?:boolean;scheduleAvailable?:boolean;history?:{id:string|number;commitment_id:string;previous_assignee:string;new_assignee:string;previous_due_date:string|null;new_due_date:string;reason:string;created_at:string}[]};
const statuses:Record<string,string>={open:'Pendiente',in_progress:'En curso',blocked:'Bloqueado',done:'Terminado'};
const format=new Intl.NumberFormat('es-CL');
const chileTime=new Intl.DateTimeFormat('es-CL',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Santiago'});
const input='min-h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
const button='min-h-10 rounded-md border px-3 text-sm font-medium disabled:opacity-50';
async function fetchRoster(url:string):Promise<Roster|null>{
  const res=await fetch(url,{credentials:'include',cache:'no-store'});
  if(res.status===403)return null;
  const body=await res.json();
  if(!res.ok)throw new Error(body.error||'No se pudieron cargar compromisos');
  return body;
}
export function OperationalExceptions({areas,day,asOf,refreshing,onRefresh}:{areas:ReviewEvidence|undefined;day:string|undefined;asOf:string|undefined;refreshing:boolean;onRefresh:()=>void}){
  const exceptions=detectOperationalExceptions(areas);
  const [code,setCode]=useState('');
  const [sourceCode,setSourceCode]=useState('');
  const [sourceAssignment,setSourceAssignment]=useState('');
  const [editing,setEditing]=useState<Assignment|null>(null);
  const [reason,setReason]=useState('');
  const assigneeInput=useRef<HTMLSelectElement>(null);
  useEffect(()=>{if(code||editing)assigneeInput.current?.focus();},[code,editing]);
  const [assignee,setAssignee]=useState('');
  const [due,setDue]=useState('');
  const [pending,setPending]=useState(false);
  const [message,setMessage]=useState('');
  const [failure,setFailure]=useState('');
  const {data,error,mutate}=useSWR(areas?'/api/gerencia/operational-exceptions':null,fetchRoster,{revalidateOnFocus:true});
  const incomplete=areas?.some(area=>area.state!=='available');
  const selected=exceptions.find(e=>e.code===code);
  const eligible=data?.assignees.filter(p=>p.codes.includes(editing?editing.source_reference.split(':')[1]:code))??[];
  const names=new Map(data?.assignees.map(p=>[p.id,p.full_name]));
  const linked=data?.items.filter(item=>exceptions.some(e=>item.source_reference===exceptionReference(e.code,day??'')))??[];
  async function submit(e:FormEvent){
    e.preventDefault();if((!selected&&!editing)||pending||refreshing||!assignee||!due)return;
    setPending(true);setMessage('');setFailure('');
    try{
      const res=await fetch('/api/gerencia/operational-exceptions',{method:editing?'PATCH':'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(editing?{id:editing.id,updatedAt:editing.updated_at,assigneeId:assignee,dueDate:due,reason}:{code,assigneeId:assignee,dueDate:due,day,observedCount:selected?.value})});
      const body=await res.json();
      if(!res.ok)throw new Error(body.error||'No se pudo guardar');
      setMessage(editing?'Cambio de asignación registrado.':body.evidenceCaptured?'Compromiso registrado con evidencia de creación. Disponible en Acciones.':'Compromiso registrado sin captura de origen. Disponible en Acciones.');setEditing(null);setCode('');setAssignee('');setDue('');setReason('');await mutate();void refreshCache('/api/gerencia/gantt-performance');void refreshCache('/api/actions/gantt-notifications');
    }catch(e){setFailure(e instanceof Error?e.message:'No se pudo guardar');}finally{setPending(false);}
  }
  function download(){
    if(!areas||!day||!asOf)return;
    const url=URL.createObjectURL(new Blob([exceptionCsv(day,asOf,exceptions,areas)],{type:'text/csv;charset=utf-8;'}));
    const a=document.createElement('a');a.href=url;a.download='motil-excepciones-'+day+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <section className="min-w-0 rounded-lg border bg-card" aria-label="Excepciones operacionales">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
      <div><h2 className="text-lg font-semibold">Excepciones operacionales</h2><p className="mt-1 text-xs text-muted-foreground">{day?'Jornada Chile · '+day:'Sin consulta de evidencia'}</p></div>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={!areas||refreshing} onClick={download}>Exportar jornada CSV</button><button className={button} disabled={refreshing} onClick={()=>{onRefresh();void mutate();}}>Actualizar</button></div>
    </div>
    <div className="grid gap-2 p-4 sm:grid-cols-3">
      {[['Indicadores con excepción',areas?exceptions.length:'N/D'],['Prioridad alta',areas?exceptions.filter(e=>e.priority==='high').length:'N/D'],['Asignaciones de esta jornada',data?(data.total>data.items.length?'≥ '+linked.length:linked.length):'N/D']].map(([label,value])=><div className="rounded-md border p-3" key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold tabular-nums">{value}</p></div>)}
    </div>
    {incomplete&&<p className="mx-4 mb-3 rounded border border-amber-500/40 bg-amber-500/5 p-3 text-xs">Hay fuentes parciales, no disponibles o restringidas. La ausencia de una excepción no confirma cumplimiento.</p>}
    <div className="grid gap-2 px-4 pb-4 md:grid-cols-2">
      {exceptions.map(item=><article key={item.code} className="min-w-0 space-y-2 rounded-md border p-3">
        <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-muted-foreground">{item.name}</span><span className={'rounded border px-2 py-0.5 text-xs '+(item.priority==='high'?'text-red-700 dark:text-red-300':'text-amber-700 dark:text-amber-300')}>{item.priority==='high'?'Alta':'Media'}</span></div>
        <div className="flex items-baseline justify-between gap-2"><h3 className="text-sm font-medium">{item.label}</h3><span className="text-2xl font-semibold tabular-nums">{format.format(item.value)}</span></div>
        <p className="text-xs text-muted-foreground">{item.note}</p>
        <div className="flex flex-wrap items-center justify-between gap-2"><a className="text-xs text-primary underline underline-offset-4" href={item.href}>Revisar módulo</a><button className={button} aria-expanded={sourceCode===item.code} onClick={()=>setSourceCode(sourceCode===item.code?'':item.code)}>{sourceCode===item.code?'Ocultar registros':'Ver registros'}</button>{data&&<button className={button} disabled={pending||refreshing} onClick={()=>{setEditing(null);setCode(item.code);setAssignee('');setDue(day??'');setMessage('');setFailure('');}}>Asignar acción</button>}</div>
        {sourceCode===item.code&&<GanttExceptionSourceRecords key={item.code+":"+day} code={item.code} recordedDay={day} expected={item.value}/>}
      </article>)}
      {!exceptions.length&&<p className="text-sm text-muted-foreground">{areas?'No se detectaron indicadores positivos con los datos consultados.':'Actualiza la evidencia para consultar excepciones.'}</p>}
    </div>
    {error&&<p role="alert" className="px-4 pb-4 text-sm text-destructive">No se pudieron cargar los compromisos. <button className="underline" onClick={()=>void mutate()}>Reintentar</button></p>}
    {data&&<div className="space-y-3 border-t p-4">
      <h3 className="font-semibold">Seguimiento de compromisos</h3>{data.captureAvailable===false&&<p className="text-xs text-muted-foreground">La captura de origen todavía no está habilitada.</p>}{data.scheduleAvailable===false&&<p className="text-xs text-muted-foreground">Los cambios de fecha y responsable aún no están habilitados.</p>}
      {(selected||editing)&&<form onSubmit={submit} className="grid gap-3 rounded-md border bg-muted/20 p-3">
        <p className="text-sm font-medium">{editing?'Modificar: '+editing.title:selected?.name+' · '+selected?.label}</p>
        <div className="grid gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-xs font-medium">Responsable<select ref={assigneeInput} aria-label="Responsable" className={input} required value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Seleccionar responsable</option>{eligible.map(p=><option key={p.id} value={p.id}>{p.full_name||'Responsable sin nombre'}</option>)}</select></label><label className="grid gap-1 text-xs font-medium">Fecha límite<input aria-label="Fecha límite" className={input} type="date" min={day} required value={due} onChange={e=>setDue(e.target.value)}/></label></div>
        {editing&&<label className="grid gap-1 text-xs font-medium">Motivo del cambio<textarea className="rounded border bg-background p-2 text-sm" required minLength={10} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
        {!eligible.length&&<p className="text-xs text-muted-foreground">No hay responsables activos con permiso de gestión de esta área.</p>}
        <div className="flex flex-wrap gap-2"><button className={button+' bg-primary text-primary-foreground'} disabled={pending||refreshing||!assignee||!due||(!!editing&&reason.trim().length<10)}>{pending?'Guardando…':editing?'Guardar cambio':'Registrar compromiso'}</button><button type="button" className={button} disabled={pending} onClick={()=>{setCode('');setEditing(null);}}>Cancelar</button></div>
      </form>}
      {message&&<p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{message}</p>}{failure&&<p role="alert" className="text-sm text-destructive">{failure}</p>}
      <div className="grid gap-2">{data.items.map(item=>{
        const origin=readGanttExceptionOrigin(item.source_reference);
        const showSource=sourceAssignment===item.id;
        return <article key={item.id} className="min-w-0 rounded-md border p-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><strong className="break-words">{item.title}</strong><span className="rounded border px-2 py-0.5 text-xs">{statuses[item.status]??item.status}</span></div><p className="mt-1 text-xs text-muted-foreground">{names.get(item.assignee_profile_id)||'Responsable no disponible'} · Vence {item.due_date??'Sin fecha'}{item.status!=='done'&&item.due_date&&day&&item.due_date<day?' · Vencido':''}</p>{origin?<div className="mt-2 space-y-2 rounded bg-muted/25 p-2">
          <p className="break-words text-xs"><span className="font-medium">Indicador de origen:</span> {origin.label} · Jornada <time dateTime={origin.day}>{origin.day}</time></p>
          {item.creationEvidence?<details className="rounded bg-background/65 p-2 text-xs">
            <summary className="cursor-pointer font-medium">Evidencia al crear: {format.format(item.creationEvidence.total)} registros</summary>
            <p className="mt-2 text-muted-foreground">Consulta del <time dateTime={item.creationEvidence.capturedAt}>{chileTime.format(new Date(item.creationEvidence.capturedAt))}</time> (Chile). Se guardaron referencias, no copias de los registros.</p>
            {item.creationEvidence.ids.length<item.creationEvidence.total&&<p className="mt-1 text-muted-foreground">Cobertura parcial: {format.format(item.creationEvidence.ids.length)} de {format.format(item.creationEvidence.total)} referencias guardadas.</p>}
            <ul aria-label="Referencias guardadas" className="mt-2 max-h-40 space-y-1 overflow-y-auto">{item.creationEvidence.ids.map(id=><li key={id} className="break-all font-mono">{id}</li>)}</ul>
          </details>:<p className="text-xs text-muted-foreground">Sin evidencia guardada al crear este compromiso.</p>}
          <button type="button" className={button} aria-expanded={showSource} onClick={()=>setSourceAssignment(showSource?'':item.id)}>{showSource?'Ocultar fuente actual':'Consultar fuente actual'}</button>
          {showSource&&<GanttExceptionSourceRecords key={item.id} code={origin.code} recordedDay={origin.day} expected={item.creationEvidence?.total}/>}
        </div>:<p className="mt-2 text-xs text-muted-foreground">Origen Gantt no verificable para este compromiso.</p>}{item.resolution_note&&<p className="mt-2 break-words text-xs">{item.resolution_note}</p>}{data.scheduleAvailable&&item.status!=='done'&&<button className={button+' mt-2'} disabled={pending} onClick={()=>{setCode('');setEditing(item);setAssignee(item.assignee_profile_id);setDue(item.due_date&&day&&item.due_date>=day?item.due_date:day??'');setReason('');setFailure('');setMessage('');}}>Cambiar responsable o fecha</button>}{data.history?.some(h=>h.commitment_id===item.id)&&<details className="mt-2 text-xs"><summary className="cursor-pointer">Historial de asignación</summary>{data.history.filter(h=>h.commitment_id===item.id).map(h=><p className="mt-2 break-words" key={h.id}>{names.get(h.previous_assignee)??'Responsable anterior no disponible'} → {names.get(h.new_assignee)??'Responsable no disponible'} · {h.previous_due_date??'Sin fecha'} → {h.new_due_date} · {h.reason}</p>)}</details>}</article>;})}</div>
      {!data.items.length&&<p className="text-sm text-muted-foreground">Todavía no hay compromisos registrados desde esta revisión.</p>}{data.total>data.items.length&&<p className="text-xs text-muted-foreground">Mostrando los últimos {data.items.length} de {data.total} compromisos.</p>}
      <a className="inline-block text-sm font-medium text-primary underline underline-offset-4" href="/dashboard/acciones">Gestionar estados y resultados en Acciones</a>
    </div>}
  </section>;
}
