'use client';
import {useState} from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import type {DailyRecoveryFocus} from '@/lib/maintenance/daily-recovery-focus.mjs';
import type {RecoveryArea,RecoveryCommitment,RecoveryCommitmentPayload} from '@/lib/maintenance/recovery-commitments.mjs';

const url='/api/maintenance/recovery-commitments?assignees=1';
const field='w-full rounded-md border bg-background px-3 py-2 text-sm';
const date=(value:string)=>value.split('-').reverse().join('-');
const ratio=(value:{onTime:number;due:number}|null)=>value&&value.due>0?value.onTime+'/'+value.due:'Sin base';
const days=(value:number|null|undefined)=>value==null?'Sin base':value.toLocaleString('es-CL',{maximumFractionDigits:1})+' días';
async function fetcher(path:string):Promise<RecoveryCommitmentPayload>{
  const response=await fetch(path,{credentials:'include',cache:'no-store'});
  if(!response.ok)throw new Error('No se pudieron consultar los compromisos.');
  return response.json();
}
type Editor={action:'create'|'reschedule'|'confirm';assetId:string;item?:RecoveryCommitment;area:RecoveryArea;dueDate:string;assigneeId:string;note:string;refreshRestriction?:boolean};
export function RecoveryCommitments({focus}:{focus?:DailyRecoveryFocus}){
  const {data,error,isLoading,mutate}=useSWR<RecoveryCommitmentPayload>(url,fetcher,{revalidateOnFocus:false,dedupingInterval:60000});
  const [editor,setEditor]=useState<Editor|null>(null);
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState<string|null>(null);
  if(data?.state==='restricted')return null;
  if(isLoading)return <p className="text-xs text-muted-foreground">Consultando compromisos de recuperación…</p>;
  if(error||!data||data.state!=='available')return <p className="border-t pt-2 text-xs text-muted-foreground">Compromisos de recuperación no disponibles.</p>;
  const active=data.items.filter(item=>item.status!=='done');
  const candidates=(focus?.entries??[]).filter(item=>item.kind!=='conflict'&&['Mantenimiento','Bodega','Compras'].includes(item.owner)&&!active.some(row=>row.recovery_asset_id===item.assetId));
  const start=(action:'reschedule'|'confirm',item:RecoveryCommitment)=>{setMessage(null);setEditor({action,assetId:item.recovery_asset_id,item,area:item.recovery_area,dueDate:item.due_date,assigneeId:item.assignee_profile_id,note:''});};
  const choose=(assetId:string)=>{
    const candidate=candidates.find(item=>item.assetId===assetId);
    if(!candidate){setEditor(null);return;}
    setMessage(null);setEditor({action:'create',assetId,area:candidate.owner as RecoveryArea,dueDate:'',assigneeId:'',note:''});
  };
  const newerFocus=editor?.action==='reschedule'?focus?.entries.find(item=>item.assetId===editor.assetId&&item.kind!=='conflict'&&['Mantenimiento','Bodega','Compras'].includes(item.owner)):null;
  const hasNewRestriction=Boolean(newerFocus&&editor?.item&&(newerFocus.label!==editor.item.recovery_restriction||newerFocus.owner!==editor.item.recovery_area||newerFocus.orderId!==editor.item.recovery_work_order_id));
  async function save(){
    if(!editor)return;
    setSaving(true);setMessage(null);
    try{
      const base=editor.action==='create'?{action:'create',assetId:editor.assetId,assigneeId:editor.assigneeId,dueDate:editor.dueDate,note:editor.note}
        :editor.action==='reschedule'?{action:'reschedule',id:editor.item?.id,revision:editor.item?.recovery_revision,assigneeId:editor.assigneeId,dueDate:editor.dueDate,note:editor.note,refreshRestriction:Boolean(editor.refreshRestriction)}
        :{action:'confirm',id:editor.item?.id,revision:editor.item?.recovery_revision,note:editor.note};
      const response=await fetch('/api/maintenance/recovery-commitments',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify(base)});
      const payload=await response.json().catch(()=>null);
      if(!response.ok||!payload?.item?.id)throw new Error(payload?.error||'No se pudo comprobar el recibo.');
      setEditor(null);setMessage('Decisión registrada.');
      void mutate().catch(()=>setMessage('Decisión registrada; actualiza la vista para comprobarla.'));
    }catch(e){setMessage(e instanceof Error?e.message:'No se pudo registrar la decisión.');}
    finally{setSaving(false);}
  }
  return <div className="space-y-3 border-t border-border pt-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="font-medium">Compromisos de recuperación</h3>
      <p className="text-xs text-muted-foreground">{data.metrics.open} abiertos · {data.metrics.overdue} vencidos · {data.metrics.confirmed} retornos confirmados</p>
    </div>
    <p className="text-xs text-muted-foreground">Cumplimiento de compromisos exigibles: {ratio(data.metrics.original)} con fecha original · {ratio(data.metrics.current)} con fecha vigente. {data.metrics.reprogrammed} reprogramados.</p>
    <p className="text-xs text-muted-foreground">{data.metrics.observedDaysMean==null?'Sin duración comprobada todavía.':data.metrics.observedDaysMean.toLocaleString('es-CL',{maximumFractionDigits:1})+' días promedio entre reporte de origen y retorno validado ('+data.metrics.observedDaysCount+' compromisos). No equivale a tiempo efectivo de detención.'}</p>
    {data.cycle?<details className="rounded-md border px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium">Tiempo de recuperación y comparación</summary>
      {data.cycle.state==='available'?<div className="space-y-1 pt-2 text-muted-foreground">
        <p>Últimos 30 días: {data.cycle.recent.count} retornos · {days(data.cycle.recent.detectionToReturn)} entre reporte y retorno confirmado.</p>
        <p>Primer inicio de OT vinculada dentro del intervalo: {data.cycle.recent.withIntervention}/{data.cycle.recent.count} casos con evidencia; {days(data.cycle.recent.detectionToIntervention)} desde reporte y {days(data.cycle.recent.interventionToReturn)} hasta retorno.</p>
        <p>30 días anteriores: {data.cycle.baseline.count} retornos · {days(data.cycle.baseline.detectionToReturn)}.</p>
        <p>{data.cycle.differenceDays==null?'Sin base comparable: mínimo cinco retornos por período.':data.cycle.differenceDays>=0?days(data.cycle.differenceDays)+' menos entre reportes y retornos.':days(-data.cycle.differenceDays)+' más entre reportes y retornos.'} Diferencia descriptiva de días calendario, no ahorro atribuible ni tiempo efectivo de detención.</p>
      </div>:<p className="pt-2 text-muted-foreground">Evidencia temporal no comprobada.</p>}
    </details>:null}
    {message?<p role="status" className="text-xs">{message}</p>:null}
    {active.length?<div className="divide-y divide-border">{active.map(item=><div key={item.id} className="space-y-1 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link href={'/dashboard/mantenimiento/equipos/'+encodeURIComponent(item.recovery_asset_id)+'/ficha'} prefetch={false} className="font-medium underline underline-offset-2">{item.assetName}</Link>
        <span className={item.dueState==='overdue'?'text-xs font-medium text-destructive':'text-xs text-muted-foreground'}>{item.dueState==='overdue'?'Vencido · ':''}{date(item.due_date)}</span>
      </div>
      <p className="text-xs">{item.recovery_restriction} · {item.assigneeName} ({item.recovery_area})</p>
      {item.dependency?<div className="space-y-1 border-l-2 pl-2 text-xs">
        <p className="font-medium">{item.dependency.label}</p>
        <p className="text-muted-foreground">{item.dependency.nextAction}</p>
      </div>:null}
      <p className="text-xs text-muted-foreground">Fecha original {date(item.recovery_original_due_date)} · {item.recovery_reschedules} reprogramaciones{item.status==='blocked'?' · Bloqueado':''}</p>
      {item.resolution_note?<p className="text-xs text-muted-foreground">{item.resolution_note}</p>:null}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" disabled={saving} onClick={()=>start('reschedule',item)}>Actualizar fecha / responsable</Button>
        <Button variant="outline" size="sm" disabled={saving} onClick={()=>start('confirm',item)}>Confirmar retorno</Button>
      </div>
    </div>)}</div>:<p className="text-xs text-muted-foreground">Sin compromisos de recuperación abiertos.</p>}
    {data.canManage&&candidates.length&&!editor?<label className="block space-y-1 text-xs font-medium">Comprometer recuperación
      <select className={field} value="" onChange={event=>choose(event.target.value)}>
        <option value="">Selecciona un equipo reportado</option>
        {candidates.map(item=><option key={item.assetId} value={item.assetId}>{item.name} · {item.label}</option>)}
      </select></label>:null}
    {editor?<div className="space-y-3 rounded-md border border-border p-3">
      <p className="font-medium">{editor.action==='confirm'?'Confirmar retorno operacional':editor.action==='reschedule'?'Actualizar compromiso':'Registrar compromiso'} · {editor.item?.assetName||candidates.find(item=>item.assetId===editor.assetId)?.name}</p>
      {editor.action!=='confirm'?<>
        {hasNewRestriction&&newerFocus?<label className="flex items-start gap-2 text-xs">
          <input type="checkbox" className="mt-1" disabled={saving} checked={Boolean(editor.refreshRestriction)} onChange={event=>setEditor({...editor,refreshRestriction:event.target.checked,
            area:event.target.checked?newerFocus.owner as RecoveryArea:editor.item!.recovery_area,assigneeId:''})}/>
          <span>Actualizar restricción al foco actual: {newerFocus.label} · {newerFocus.owner}. Se mantiene la fecha original en el historial.</span>
        </label>:null}
        <label className="block space-y-1 text-xs">Responsable · {editor.area}
          <select className={field} value={editor.assigneeId} disabled={saving} onChange={event=>setEditor({...editor,assigneeId:event.target.value})}>
            <option value="">Seleccionar responsable</option>{data.assignees.filter(person=>person.areas.includes(editor.area)).map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
          </select></label>
        <label className="block space-y-1 text-xs">Fecha comprometida
          <input className={field} type="date" min={data.date} value={editor.dueDate} disabled={saving} onChange={event=>setEditor({...editor,dueDate:event.target.value})}/>
        </label>
      </>:<p className="text-xs text-muted-foreground">Se requiere un reporte posterior y validado como disponible. No se cambia el estado del equipo ni se cierra una OT.</p>}
      <label className="block space-y-1 text-xs">{editor.action==='confirm'?'Confirmación humana y evidencia revisada':'Motivo y compromiso acordado'}
        <textarea className={field} rows={3} maxLength={1000} value={editor.note} disabled={saving} onChange={event=>setEditor({...editor,note:event.target.value})}/>
      </label>
      <div className="flex gap-2"><Button size="sm" disabled={saving||editor.note.trim().length<10||(editor.action!=='confirm'&&(!editor.assigneeId||!editor.dueDate||(editor.dueDate<data.date&&editor.dueDate!==editor.item?.due_date)))} onClick={()=>void save()}>{saving?'Guardando…':'Registrar decisión'}</Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={()=>setEditor(null)}>Cancelar</Button></div>
    </div>:null}
    {data.items.some(item=>item.status==='done')?<details><summary className="cursor-pointer text-xs font-medium">Retornos confirmados</summary>
      {data.items.filter(item=>item.status==='done').map(item=><p key={item.id} className="py-1 text-xs">{item.assetName} · {item.recovery_return_on?date(item.recovery_return_on):'Sin fecha comprobada'} · {item.assigneeName}</p>)}
    </details>:null}
  </div>;
}
