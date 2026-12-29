'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { verifiedDurationSeconds, type ReconciliationAction, type TechnicalCloseState } from '@/lib/maintenance/technical-close-reconciliation.mjs';

type Reading={id:string;meter_hours:number;recorded_at:string;source_type:string};
type Response={eligible:boolean;available?:boolean;state?:TechnicalCloseState;canAttach?:boolean;canReview?:boolean;canValidate?:boolean;meterCandidates?:Reading[];hasAsset?:boolean;hasCostIdentity?:boolean;currentCostCenterId?:string|null;costCenters?:Array<{id:string;code:string;name:string|null}>;needsCorrectiveMeter?:boolean;hasUnavailableEvidence?:boolean;pendingPlanSteps?:number;cost?:Record<string,unknown>|null};
const date=(value:string|null)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('es-CL',{timeZone:'America/Santiago'}):'No confirmado';
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value.toLocaleString('es-CL'):typeof value==='string'&&value.trim()&&Number.isFinite(Number(value))?Number(value).toLocaleString('es-CL'):'No informado';
const seconds=(value:number|null)=>value===null?'Sin intervalo verificable':[Math.floor(value/3600),Math.floor(value%3600/60),value%60].map(n=>String(n).padStart(2,'0')).join(':');
const fetcher=async(url:string):Promise<Response>=>{
  const res=await fetch(url,{credentials:'include',cache:'no-store'});
  if(res.status===403)return {eligible:false};
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw new Error(data?.error||'No se pudo consultar la conciliación.');
  return data;
};
const costChecks:Record<string,string>={open_procurement_orders:'Compras pendientes',pending_parts:'Repuestos pendientes',unmet_material_requirements:'Materiales sin conciliar',pending_external_services:'Servicios pendientes',open_labor_entries:'Registros de labor abiertos'};

export function TechnicalCloseReconciliation({workOrderId,onReconciled}:{workOrderId:string;onReconciled?:()=>unknown|Promise<unknown>}){
  const key='/api/maintenance/work-orders/'+encodeURIComponent(workOrderId)+'/reconciliation';
  const {mutate:refreshScope}=useSWRConfig();
  const {data,error,isLoading,mutate}=useSWR<Response>(key,fetcher,{revalidateOnFocus:true});
  const [readingId,setReadingId]=useState('');
  const [meterNote,setMeterNote]=useState('');
  const [timeForm,setTimeForm]=useState<Record<string,{resolution:'verified'|'exclude';duration:string;note:string}>>({});
  const [costNote,setCostNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [failed,setFailed]=useState(false);
  const [unavailableNote,setUnavailableNote]=useState('');
  const [ccForm,setCcForm]=useState({id:'',note:''});
  const lock=useRef(false);
  // Exact request ID persists for an identical retry after an ambiguous response.
  const retry=useRef<{signature:string;requestId:string}|null>(null);
  const state=data?.state;
  async function submit(action:ReconciliationAction,payload:Record<string,unknown>){
    if(!state||lock.current)return;
    lock.current=true;setBusy(true);setMessage('');setFailed(false);
    const signature=JSON.stringify({closeEventId:state.closeEventId,action,payload});
    if(retry.current?.signature!==signature)retry.current={signature,requestId:window.crypto.randomUUID()};
    try{
      const res=await fetch(key,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({closeEventId:state.closeEventId,requestId:retry.current.requestId,action,payload})});
      const result=await res.json().catch(()=>null);
      if(!res.ok||!result?.receipt||String(result.receipt.close_event_id)!==state.closeEventId)throw new Error(result?.error||'No se pudo comprobar el recibo.');
      await Promise.all([mutate(),refreshScope('/api/maintenance/work-orders/'+encodeURIComponent(workOrderId)+'/execution'),refreshScope('/api/maintenance/work-orders/'+encodeURIComponent(workOrderId)+'/final-cost'),onReconciled?.()]);retry.current=null;setMessage('Guardado y verificado en el cierre técnico.');
    }catch(e){setFailed(true);setMessage(e instanceof Error?e.message:'No se pudo comprobar la conciliación. Actualiza antes de reintentar.');}
    finally{lock.current=false;setBusy(false);}
  }
  if(isLoading)return <p className="text-sm text-muted-foreground" role="status">Revisando antecedentes del cierre técnico…</p>;
  if(error)return <p role="alert" className="text-sm text-destructive">No se pudo cargar la conciliación. <Button type="button" variant="outline" size="sm" onClick={()=>void mutate()}>Reintentar</Button></p>;
  if(!data?.eligible)return null;
  if(!data.available||!state)return <Card><CardHeader><CardTitle className="text-base">Conciliación posterior</CardTitle></CardHeader><CardContent><p className="text-sm">El cierre técnico está registrado. La conciliación aún no está habilitada; no se reabrirá la OT.</p></CardContent></Card>;
  const unresolved=state.timeSegments.filter(segment=>!segment.decision);
  const meterPending=state.pendingSchedule||Boolean(state.attachment&&!state.meterValidated)||Boolean(data.needsCorrectiveMeter&&!state.meterValidated&&!state.meterUnavailable&&!data.hasUnavailableEvidence);
  const selectedCostCenter=ccForm.id||data.currentCostCenterId||'';
  const costBlockers=Object.entries(costChecks).filter(([k])=>Number(data.cost?.[k])>0).map(([,label])=>label);
  if(data.cost?.external_cost_conflict===true)costBlockers.push('Costo externo contradictorio');
  if(data.hasCostIdentity===false)costBlockers.push('Falta equipo o centro de costo canónico');
  if(Number(data.pendingPlanSteps)>0)costBlockers.push('Pasos del plan estándar pendientes')
  return <Card className="shadow-none">
    <CardHeader><CardTitle className="flex flex-wrap items-center gap-2 text-base">Conciliación posterior del cierre <Badge variant="secondary">OT cerrada</Badge></CardTitle>
      <p className="text-sm text-muted-foreground">Cierre registrado el {date(state.closedAt)}. Completa los antecedentes sin reabrir la orden ni el cronómetro.</p>
    </CardHeader>
    <CardContent className="space-y-5">
      <div className="grid gap-2 sm:grid-cols-3">
        <Badge variant="outline">{state.meterValidated?'Horómetro respaldado':state.meterUnavailable?'No disponible conciliado':data.hasUnavailableEvidence?'No disponible documentado':meterPending?'Horómetro pendiente':data.hasAsset?'Horómetro sin respaldo':'Sin equipo asociado'}</Badge>
        <Badge variant="outline">{unresolved.length?unresolved.length+' tramo(s) por revisar':'Sin tramos pendientes'}</Badge>
        <Badge variant="outline">{state.costFinalized?'Costo conciliado':'Costo pendiente'}</Badge>
      </div>
      <section className="space-y-3 rounded-lg border p-4" aria-label="Horómetro de cierre">
        <h3 className="font-semibold">1. Horómetro real y pauta preventiva</h3>
        {data.hasUnavailableEvidence?<p className="text-sm text-muted-foreground">Existe una declaración previa de horómetro no disponible para este ciclo. No equivale a una lectura real.</p>:null}
        {state.pendingSchedule?<p className="text-sm text-muted-foreground">La pauta sigue vinculada. Avanzará solo tras validar esta lectura real.</p>:null}
        {state.meterUnavailable?<p className="text-sm">Horómetro no disponible documentado por conciliación posterior. No se inventa lectura ni avanza pauta preventiva.</p>:null}
        {state.meterValidated?<p className="text-sm">Lectura respaldada{state.validatedMeter?': '+number(state.validatedMeter.meter_hours)+' h':''}. {state.pendingSchedule?'La pauta aún requiere revisión.':'Sin avance preventivo pendiente.'}</p>:null}
        {state.attachment&&!state.meterValidated?<div className="space-y-2"><p className="text-sm">Lectura adjunta: {number(state.attachment.meterHours)} h · {date(state.attachment.recordedAt)}. Pendiente de validación independiente.</p>
          {data.canValidate?<Button type="button" disabled={busy} onClick={()=>void submit('validate_meter',{attachment_event_id:state.attachment?.eventId})}>Validar lectura y pauta</Button>:null}</div>:null}
        {!state.meterValidated&&data.hasAsset&&data.canAttach?<div className="space-y-2">
          <label className="block text-sm font-medium" htmlFor="close-reading">Lectura real del equipo durante este ciclo</label>
          <select id="close-reading" value={readingId} onChange={e=>setReadingId(e.target.value)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="">Selecciona una lectura respaldada</option>
            {(data.meterCandidates||[]).map(r=><option key={r.id} value={r.id}>{number(r.meter_hours)} h · {date(r.recorded_at)} · {r.source_type}</option>)}
          </select>
          {!data.meterCandidates?.length?<p className="text-sm text-muted-foreground">No hay una lectura del equipo dentro del intervalo del cierre. <Link className="underline" href="/dashboard/mantenimiento/horometros/registrar">Registrar horómetro real</Link> con fecha efectiva; no se aceptarán lecturas posteriores como si fueran del cierre.</p>:null}
          <label className="block text-sm" htmlFor="close-reading-note">Respaldo de la lectura (documento, foto o registro)</label><textarea id="close-reading-note" value={meterNote} maxLength={1500} onChange={e=>setMeterNote(e.target.value)} className="w-full rounded-md border border-input p-2 text-sm" rows={2}/>
          <Button type="button" disabled={busy||!readingId||meterNote.trim().length<8} onClick={()=>void submit('attach_meter',{reading_id:readingId,evidence_note:meterNote.trim()})}>{state.attachment?'Cambiar lectura adjunta':'Adjuntar lectura para revisión'}</Button>
        </div>:null}
        {data.canReview&&!state.meterValidated&&!state.meterUnavailable&&!state.attachment&&data.hasAsset&&!state.costFinalized&&!state.pendingSchedule?
          <div className="space-y-2 rounded-md bg-muted/30 p-3">
            <p className="text-sm font-medium">¿El horómetro no estaba disponible durante la faena?</p>
            <p className="text-sm text-muted-foreground">Si ya no existe lectura dentro del intervalo original, el supervisor puede documentarlo ahora con fecha real de registro. No se altera la hora de cierre ni se acepta una lectura inventada.</p>
            <label className="block text-sm">Motivo y respaldo de horómetro no disponible<textarea value={unavailableNote} maxLength={1500} onChange={e=>setUnavailableNote(e.target.value)} className="mt-1 w-full rounded-md border border-input p-2" rows={2}/></label>
            <Button type="button" variant="outline" disabled={busy||unavailableNote.trim().length<8} onClick={()=>void submit('mark_meter_unavailable',{evidence_note:unavailableNote.trim()})}>Documentar horómetro no disponible</Button>
          </div>:null}
        {!data.hasAsset?<p className="text-sm text-muted-foreground">No se puede asociar un horómetro sin equipo canónico. No se infiere una lectura.</p>:null}
      </section>
      <section className="space-y-3 rounded-lg border p-4" aria-label="Revisión de tiempo">
        <h3 className="font-semibold">2. Tiempo pendiente de revisión</h3>
        {!state.timeSegments.length?<p className="text-sm text-muted-foreground">No hay tramos inciertos en este ciclo.</p>:null}
        {state.timeSegments.map(segment=>{
          const form=timeForm[segment.eventId]||{resolution:'verified' as const,duration:'',note:''};
          const set=(next:Partial<typeof form>)=>setTimeForm(old=>({...old,[segment.eventId]:{...form,...next}}));
          const actual=verifiedDurationSeconds(form.duration);
          const valid=form.resolution==='exclude'||(actual!==null&&segment.observedSeconds!==null&&actual<=segment.observedSeconds);
          return <div className="space-y-2 rounded-md bg-muted/30 p-3" key={segment.eventId}>
            <p className="text-sm">Tramo observado: {date(segment.start)} — {date(segment.end)}</p>
            <p className="text-sm">Transcurrido sin confirmar: {seconds(segment.observedSeconds)}.</p>
            {segment.decision?<p className="text-sm">Revisado: {segment.decision.resolution==='exclude'?'Sin tiempo verificable; excluido del total':seconds(Number(segment.decision.verified_seconds))+' verificado'}.</p>:data.canReview&&!state.costFinalized?<div className="space-y-2">
              <label className="block text-sm" htmlFor={'resolution-'+segment.eventId}>Resultado del respaldo</label>
              <select id={'resolution-'+segment.eventId} value={form.resolution} onChange={e=>set({resolution:e.target.value as 'verified'|'exclude'})} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="verified">Tiempo trabajado respaldado</option><option value="exclude">No hay tiempo verificable; excluir</option></select>
              {form.resolution==='verified'?<label className="block text-sm">Tiempo real (HH:MM:SS)<input value={form.duration} onChange={e=>set({duration:e.target.value})} placeholder="00:00:00" className="mt-1 h-11 w-full rounded-md border border-input px-3" /></label>:null}
              <label className="block text-sm">Referencia del documento o registro que respalda la revisión<textarea value={form.note} maxLength={1500} onChange={e=>set({note:e.target.value})} className="mt-1 w-full rounded-md border border-input p-2" rows={2}/></label>
              <Button type="button" disabled={busy||!valid||form.note.trim().length<8} onClick={()=>void submit('resolve_time',{timer_event_id:segment.eventId,resolution:form.resolution,evidence_note:form.note.trim(),...(form.resolution==='verified'?{verified_seconds:actual}:{})})}>Registrar revisión del tramo</Button>
            </div>:<p className="text-sm text-muted-foreground">El supervisor autorizado debe revisar este tramo. No se agrega automáticamente al total.</p>}
          </div>;
        })}
      </section>
      <section className="space-y-3 rounded-lg border p-4" aria-label="Costo de cierre">
        <h3 className="font-semibold">3. Conciliación del costo del ciclo</h3>
        {state.costFinalized?<p className="text-sm">Snapshot del ciclo {number(state.costFinalized.closure_sequence)} · Costo total registrado: {number(state.costFinalized.total_cost)}.</p>:<>
          <p className="text-sm text-muted-foreground">El costo definitivo aún no se ha congelado. No se reutiliza el snapshot de un cierre anterior.</p>
          <p className="text-xs text-muted-foreground">Fuente de verdad: registros canónicos de MOTIL (centro de costo confirmado, repuestos y servicios registrados en MOTIL). Los valores de Laudus son contraste contable externo y no se copian automáticamente a esta conciliación.</p>
          {data.canReview?<><p className="text-sm">Costo canónico disponible: {number(data.cost?.total_cost)} (pendiente de conciliación).</p>
            {data.hasAsset?<div className="space-y-2 rounded-md bg-muted/30 p-3">
              <p className="text-sm font-medium">Centro de costo MOTIL</p>
              <select aria-label="Centro de costo MOTIL" value={selectedCostCenter} onChange={e=>setCcForm(f=>({...f,id:e.target.value}))} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Selecciona centro de costo</option>
                {(data.costCenters||[]).map(cc=><option key={cc.id} value={cc.id}>{cc.code} · {cc.name||'Sin nombre'}</option>)}
              </select>
              <label className="block text-sm">Respaldo de imputación<textarea value={ccForm.note} maxLength={1500} onChange={e=>setCcForm(f=>({...f,note:e.target.value}))} placeholder="Ej.: Centro confirmado según activo intervenido" className="mt-1 w-full rounded-md border border-input p-2" rows={2}/></label>
              <Button type="button" variant="outline" disabled={busy||!selectedCostCenter||ccForm.note.trim().length<8} onClick={()=>void submit('assign_cost_center',{cost_center_id:selectedCostCenter,evidence_note:ccForm.note.trim()})}>Confirmar centro de costo</Button>
            </div>:null}
            {costBlockers.length?<ul className="list-disc pl-5 text-sm">{costBlockers.map(b=><li key={b}>{b}</li>)}</ul>:null}
            {meterPending||unresolved.length?<p className="text-sm">Completa los antecedentes pendientes antes de consolidar el costo.</p>:null}
            <label className="block text-sm">Respaldo de conciliación de costos<textarea value={costNote} maxLength={1500} onChange={e=>setCostNote(e.target.value)} className="mt-1 w-full rounded-md border border-input p-2" rows={2}/></label>
            <Button type="button" disabled={busy||!data.cost||meterPending||unresolved.length>0||costBlockers.length>0||costNote.trim().length<8} onClick={()=>void submit('finalize_cost',{evidence_note:costNote.trim()})}>Consolidar costo del ciclo</Button></>:null}
        </>}
      </section>
      {message?<p role={failed?'alert':'status'} className={failed?'text-sm text-destructive':'text-sm text-foreground'}>{message}</p>:null}
    </CardContent>
  </Card>;
}
