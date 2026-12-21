'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { CanonicalBudgetWorkbook } from '@/components/finance/canonical-budget-workbook';

type Version={id:string;version:number;status:'draft'|'approved'|'superseded';source_file_name:string|null;source_reference:string;source_sha256:string|null;base_version_id:string|null;approval_authority:string|null;approval_decision_date:string|null;approval_reference:string|null;approved_by:string|null;approved_at:string|null;approval_document_id:string|null;approval_evidence_sha256:string|null};
type Allocation={project_id:string;project_name:string;amount_clp:string;reference:string};
type Line={id:string;cost_center_code:string;name:string;budget_clp:string;allocated_clp:string;unallocated_clp:string;source_reference:string;allocations:Allocation[]};
type Evidence={cost_center_code:string;event_type:string;records:number;amount_clp:string|null;last_event:string};
type Document={id:string;original_name:string;sha256:string};
type Event={id:string;actor_id:string;event_type:string;created_at:string;event_data:Record<string,unknown>};
type Workspace={year:number;can_edit:boolean;selected_id:string|null;revision:string;versions:Version[];lines:Line[];evidence:Evidence[];projects:{id:string;project_name:string}[];documents:Document[];events:Event[];as_of:string};
type Preview={lines:{row:number;code:string;center:string;amountClp:string;sourceReference:string}[];errors:string[];totalClp:string|null};
const labels={draft:'Borrador',approved:'Autorizado',superseded:'Reemplazado'};
const num=new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0});
function clp(value:string|null|undefined) {
  if(value==null)return 'Sin evidencia';
  try{return num.format(BigInt(value));}catch{return value+' CLP';}
}
const field='w-full rounded-md bg-background px-3 py-2.5 text-sm ring-1 ring-border focus:ring-2 focus:ring-primary disabled:opacity-50';
const panel='rounded-xl bg-muted/45 p-4 sm:p-6 space-y-4';
const eventLabels:Record<string,string>={draft_created:'Borrador creado',allocation_set:'Asignación registrada',external_approval_recorded:'Autorización externa registrada',superseded:'Versión reemplazada'};

export default function BudgetPage(){
  const [year,setYear]=useState(2027),[selectedId,setSelectedId]=useState<string|null>(null);
  const [data,setData]=useState<Workspace|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [message,setMessage]=useState(''),[error,setError]=useState('');
  const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState<Preview|null>(null),[sourceRef,setSourceRef]=useState(''),[requestId,setRequestId]=useState(''),[fileInputKey,setFileInputKey]=useState(0);
  const [lineId,setLineId]=useState(''),[projectId,setProjectId]=useState(''),[amount,setAmount]=useState(''),[allocRef,setAllocRef]=useState('');
  const [authority,setAuthority]=useState(''),[decisionDate,setDecisionDate]=useState(''),[sourceDoc,setSourceDoc]=useState(''),[approvalDoc,setApprovalDoc]=useState(''),[approvalRef,setApprovalRef]=useState(''),[confirmed,setConfirmed]=useState(false);
  const selected=data?.versions.find(v=>v.id===data.selected_id);
  const editable=!!data?.can_edit&&selected?.status==='draft'&&!loading;
  const selectedLine=data?.lines.find(l=>l.id===lineId);
  const reload=useCallback(async(signal?:AbortSignal)=>{
    setLoading(true);setError('');setData(null);setConfirmed(false);
    try{
      const res=await fetch('/api/project-control/budgets?year='+year+(selectedId?'&version='+encodeURIComponent(selectedId):''),{cache:'no-store',signal});
      const result=await res.json();
      if(!res.ok)throw new Error(result.error||'No se pudo cargar el presupuesto.');
      if(!signal?.aborted){setData(result);setLoading(false);}
    }catch(e){if(!signal?.aborted){setError(e instanceof Error?e.message:'No se pudo cargar el presupuesto.');setLoading(false);}}
  },[year,selectedId]);
  useEffect(()=>{const controller=new AbortController();void reload(controller.signal);return()=>controller.abort();},[reload]);
  useEffect(()=>{setLineId('');setProjectId('');setAmount('');setAllocRef('');setAuthority('');setDecisionDate('');setSourceDoc('');setApprovalDoc('');setApprovalRef('');setConfirmed(false);},[data?.selected_id]);
  function chooseFile(next:File|null){if(!next)setFileInputKey(x=>x+1);setFile(next);setPreview(null);setRequestId(next?crypto.randomUUID():'');setMessage('');setError('');}
  async function submit(body:FormData|Record<string,unknown>,action:string){
    setBusy(true);setMessage('');setError('');
    try{
      const form=body instanceof FormData;
      const res=await fetch('/api/project-control/budgets',{method:'POST',headers:form?undefined:{'Content-Type':'application/json'},body:form?body:JSON.stringify(body)});
      const result=await res.json();
      if(!res.ok)throw new Error(result.error||'No se registró la operación.');
      if(action==='preview'){setPreview(result);return;}
      setMessage(action==='create'?'Borrador registrado. No constituye autorización.':action==='allocate'?'Asignación registrada.':'Autorización externa registrada; versión congelada.');
      if(action==='create'){chooseFile(null);setSourceRef('');setMessage('Borrador registrado. No constituye autorización.');setSelectedId(result.version_id);}
      else if(action==='allocate'){setAmount('');setAllocRef('');}
      else setConfirmed(false);
      if(action!=='create'||selectedId===result.version_id)await reload();
    }catch(e){setError(e instanceof Error?e.message:'No se pudo completar la operación.');}
    finally{setBusy(false);}
  }
  function workbook(action:'preview'|'create'){
    if(!file)return;
    const form=new FormData();form.set('file',file);form.set('year',String(year));form.set('action',action);
    form.set('request_id',requestId);form.set('reference',sourceRef);form.set('base_version_id',selected?.id??'');void submit(form,action);
  }
  const total=data?.lines.reduce((sum,l)=>sum+BigInt(l.budget_clp),BigInt(0)).toString();
  const allocated=data?.lines.reduce((sum,l)=>sum+BigInt(l.allocated_clp),BigInt(0)).toString();
  const matching=data?.documents.filter(d=>d.sha256===selected?.source_sha256)??[];
  const approvalOptions=data?.documents.filter(d=>d.sha256!==selected?.source_sha256&&!data.versions.some(v=>v.id!==selected?.id&&v.approval_evidence_sha256===d.sha256))??[];
  const evidence=(line:Line,type:string)=>data?.evidence.find(e=>e.cost_center_code===line.cost_center_code&&e.event_type===type);
  return <main className="mx-auto w-full max-w-[1600px] space-y-6 pb-12">
    <header className="space-y-2">
      <Link className="text-sm text-muted-foreground hover:text-foreground" href="/dashboard/finanzas">Finanzas</Link>
      <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">Presupuestos</h1>
      <p className="text-sm text-muted-foreground">Versiones, partidas, asignación por proyecto y evidencia financiera.</p>
    </header>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">Ejercicio<select className={field} value={year} disabled={busy} onChange={e=>{setYear(Number(e.target.value));setSelectedId(null);chooseFile(null);}}>{Array.from({length:74},(_,i)=><option key={2027+i}>{2027+i}</option>)}</select></label>
      <label className="min-w-48 flex-1 text-sm sm:flex-none">Versión<select className={field} disabled={busy||loading||!data?.versions.length} value={data?.selected_id??''} onChange={e=>{setSelectedId(e.target.value);setMessage('');setPreview(null);setRequestId(crypto.randomUUID());}}>{!data?.versions.length&&<option value="">Sin versiones</option>}{data?.versions.map(v=><option key={v.id} value={v.id}>V{v.version} · {labels[v.status]}</option>)}</select></label>
      <Button variant="outline" disabled={busy||loading} onClick={()=>void reload()}>Actualizar</Button>
    </div>
    {error&&<p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    {message&&<p role="status" className="rounded-md bg-muted p-3 text-sm">{message}</p>}
    {loading&&<p role="status" className="text-sm text-muted-foreground">Consultando presupuesto…</p>}
    {data&&<>
      <CanonicalBudgetWorkbook />
      {!selected?<section className={panel}><h2 className="font-medium">Todavía no hay un presupuesto para {year}</h2><p className="text-sm text-muted-foreground">Carga el Excel validado para crear la primera versión. No se muestran montos estimados ni valores ficticios.</p></section>:
      <>
      <div className="grid gap-3 sm:grid-cols-3">
        {[['Presupuesto de la versión',clp(total)],['Asignado a proyectos',clp(allocated)],['Pendiente de asignar',clp((BigInt(total??0)-BigInt(allocated??0)).toString())]].map(([label,value])=><div key={label} className="rounded-lg bg-muted/60 p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-all text-xl font-medium tabular-nums">{value}</p></div>)}
      </div>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-medium">Versión {selected.version} · {labels[selected.status]}</h2><span className="text-xs text-muted-foreground">{data.can_edit?'Registro financiero':'Solo lectura'}</span></div>
        <p className="break-words text-sm">{selected.source_file_name||'Archivo no registrado'} · {selected.source_reference}</p>
        {selected.base_version_id&&<p className="text-xs text-muted-foreground">Revisión de V{data.versions.find(v=>v.id===selected.base_version_id)?.version??'—'}</p>}
        {selected.status!=='draft'&&<p className="text-sm">Autorización: {selected.approval_authority==='gerencia'?'Gerencia':selected.approval_authority==='directorio'?'Directorio':'Respaldo histórico pendiente'} · {selected.approval_decision_date??'Sin fecha'} · {selected.approval_reference??'Sin referencia'}</p>}
        <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="text-xs text-muted-foreground"><tr><th className="p-2">Partida / centro</th><th className="p-2 text-right">Presupuesto</th><th className="p-2 text-right">Asignado</th><th className="p-2 text-right">Sin asignar</th><th className="p-2 text-right">Costos activos reconocidos</th><th className="p-2 text-right">Evidencia OC</th></tr></thead><tbody>{data.lines.map(line=><tr key={line.id} className="border-t border-border/50"><td className="p-2"><span className="font-medium">{line.cost_center_code} · {line.name}</span><p className="text-xs text-muted-foreground">{line.source_reference}</p>{line.allocations.map(a=><p key={a.project_id} className="text-xs">{a.project_name}: {clp(a.amount_clp)} · {a.reference}</p>)}</td><td className="p-2 text-right tabular-nums">{clp(line.budget_clp)}</td><td className="p-2 text-right tabular-nums">{clp(line.allocated_clp)}</td><td className="p-2 text-right tabular-nums">{clp(line.unallocated_clp)}</td>{['actual_cost','purchase_commitment'].map(type=>{const e=evidence(line,type);return <td key={type} className="p-2 text-right tabular-nums">{clp(e?.amount_clp)}{e&&<p className="text-xs text-muted-foreground">{e.records} registros · {new Date(e.last_event).toLocaleDateString('es-CL',{timeZone:'America/Santiago'})}</p>}</td>;})}</tr>)}</tbody></table></div>
        <p className="text-xs text-muted-foreground">Evidencia canónica parcial al {new Date(data.as_of).toLocaleString('es-CL',{timeZone:'America/Santiago'})}. Costos de activos y órdenes de compra se muestran por separado; no equivalen a devengo, saldo disponible ni compromisos abiertos. La ejecución contable oficial está pendiente de conciliación.</p>
      </section>
      {editable&&<section className={panel}><h2 className="font-medium">Asignar presupuesto a un proyecto</h2>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void submit({year,action:'allocate',version_id:selected.id,line_id:lineId,project_id:projectId,amount_clp:amount,expected_amount:selectedLine?.allocations.find(a=>a.project_id===projectId)?.amount_clp??null,reference:allocRef},'allocate');}}>
          <label className="text-sm">Partida<select className={field} required value={lineId} onChange={e=>{setLineId(e.target.value);setProjectId('');setAmount('');setAllocRef('');}}><option value="">Seleccionar</option>{data.lines.map(l=><option key={l.id} value={l.id}>{l.cost_center_code} · {l.name}</option>)}</select></label>
          <label className="text-sm">Proyecto<select className={field} required value={projectId} onChange={e=>{setProjectId(e.target.value);const old=selectedLine?.allocations.find(a=>a.project_id===e.target.value);setAmount(old?.amount_clp??'');setAllocRef(old?.reference??'');}}><option value="">Seleccionar</option>{data.projects.map(p=><option key={p.id} value={p.id}>{p.project_name}</option>)}</select></label>
          <label className="text-sm">Monto total asignado (CLP)<input className={field} required inputMode="numeric" pattern="[0-9]{1,15}" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="Entero sin separadores"/></label>
          <label className="text-sm">Referencia<input className={field} required maxLength={500} value={allocRef} onChange={e=>setAllocRef(e.target.value)}/></label>
          <p className="text-xs text-muted-foreground sm:col-span-2">El monto reemplaza la asignación de este proyecto; ingresar 0 la libera. {selectedLine?'Sin asignar: '+clp(selectedLine.unallocated_clp):''}</p>
          <Button type="submit" disabled={busy||!lineId||!projectId||!amount||!allocRef.trim()}>Guardar asignación</Button>
        </form>
      </section>}
      {editable&&<section className={panel}><h2 className="font-medium">Registrar autorización externa</h2><p className="text-sm text-muted-foreground">Gerencia o Directorio autoriza. Finanzas registra el respaldo, no otorga la autorización. Se requiere el Excel exacto y un documento independiente, ya clasificados en el área Finanzas por recepción documental.</p>
        {!matching.length||!approvalOptions.length?<p className="rounded-md bg-background p-3 text-sm">Pendiente: archivo fuente exacto y documento de autorización en recepción documental. La autorización permanece bloqueada.</p>:<form className="grid gap-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void submit({year,action:'record_approval',version_id:selected.id,authority,decision_date:decisionDate,source_document_id:sourceDoc,approval_document_id:approvalDoc,reference:approvalRef,external_approval_confirmed:confirmed,expected_revision:data.revision},'record_approval');}}>
        <label className="text-sm">Autoridad<select className={field} required value={authority} onChange={e=>{setAuthority(e.target.value);setConfirmed(false);}}><option value="">Seleccionar</option><option value="gerencia">Gerencia</option><option value="directorio">Directorio</option></select></label>
        <label className="text-sm">Fecha de decisión<input className={field} type="date" required value={decisionDate} onChange={e=>{setDecisionDate(e.target.value);setConfirmed(false);}}/></label>
        <label className="text-sm">Excel fuente<select className={field} required value={sourceDoc} onChange={e=>{setSourceDoc(e.target.value);setConfirmed(false);}}><option value="">Seleccionar</option>{matching.map(d=><option key={d.id} value={d.id}>{d.original_name}</option>)}</select></label>
        <label className="text-sm">Acta / respaldo<select className={field} required value={approvalDoc} onChange={e=>{setApprovalDoc(e.target.value);setConfirmed(false);}}><option value="">Seleccionar</option>{approvalOptions.map(d=><option key={d.id} value={d.id}>{d.original_name}</option>)}</select></label>
        <label className="text-sm sm:col-span-2">Referencia de autorización<input className={field} required maxLength={500} value={approvalRef} onChange={e=>{setApprovalRef(e.target.value);setConfirmed(false);}}/></label>
        <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Confirmo que la decisión externa corresponde a esta versión y sus asignaciones. Al registrarla, esta versión queda congelada.</label>
        <Button type="submit" disabled={busy||!confirmed||!authority||!decisionDate||!sourceDoc||!approvalDoc||!approvalRef.trim()}>Registrar respaldo de autorización</Button>
        </form>}
      </section>}
      <section className={panel}><h2 className="font-medium">Historial de la versión</h2>{data.events.length===0?<p className="text-sm text-muted-foreground">Esta versión no tiene eventos registrados.</p>:<ul className="space-y-2 text-sm">{data.events.map(e=><li key={e.id} className="rounded-md bg-background/70 p-3"><p>{eventLabels[e.event_type]??e.event_type}</p><p className="text-xs text-muted-foreground">{new Date(e.created_at).toLocaleString('es-CL',{timeZone:'America/Santiago'})} · Usuario {e.actor_id}</p></li>)}</ul>}</section>
      </>}
      {data.can_edit&&<section className={panel}><h2 className="font-medium">{selected?'Crear una revisión':'Crear primer borrador'}</h2>
        <p className="text-sm text-muted-foreground">Hoja Presupuesto con cuatro columnas exactas: Año, Centro de costo, Monto anual CLP, Referencia. Códigos como texto, montos enteros y sin fórmulas. La revisión no copia asignaciones automáticamente.</p>
        <label className="block text-sm">Excel de presupuesto<input key={fileInputKey} className={field} type="file" accept=".xlsx" disabled={busy} onChange={e=>chooseFile(e.target.files?.[0]??null)}/></label>
        {file&&<p className="text-xs break-words text-muted-foreground">{file.name}</p>}
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy||!file} onClick={()=>workbook('preview')}>Validar Excel</Button></div>
        {preview&&<div className="space-y-3">{preview.errors.length>0?<ul className="list-disc space-y-1 pl-5 text-sm text-destructive">{preview.errors.map((e,i)=><li key={i}>{e}</li>)}</ul>:<p className="text-sm">{preview.lines.length} partidas válidas · {clp(preview.totalClp)}</p>}
          {preview.lines.length>0&&<div className="max-h-72 overflow-auto"><table className="w-full min-w-[450px] text-sm"><thead><tr className="text-left text-muted-foreground"><th className="p-2">Centro</th><th className="p-2">Referencia</th><th className="p-2 text-right">CLP</th></tr></thead><tbody>{preview.lines.map(l=><tr key={l.row} className="border-t border-border/50"><td className="p-2">{l.code} · {l.center}</td><td className="p-2">{l.sourceReference}</td><td className="p-2 text-right">{clp(l.amountClp)}</td></tr>)}</tbody></table></div>}
          {!preview.errors.length&&<><label className="block text-sm">Referencia de la versión<input className={field} disabled={busy} value={sourceRef} maxLength={500} onChange={e=>setSourceRef(e.target.value)}/></label><Button disabled={busy||!sourceRef.trim()} onClick={()=>workbook('create')}>Guardar borrador</Button></>}
        </div>}
      </section>}
    </>}
  </main>;
}
