'use client';

import Link from 'next/link';
import {useRef,useState,type FormEvent} from 'react';
import useSWR from 'swr';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {SERVICE_CONFORMITY_API,SERVICE_CONFORMITY_PATH,SERVICE_OUTCOME_LABELS,type ServiceConformityData} from '@/lib/procurement/service-conformity.mjs';

async function read(url:string):Promise<ServiceConformityData> {
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  const body=await response.json().catch(()=>null);
  if(!response.ok||!body)throw new Error(body?.error||'No se pudo verificar el expediente.');
  return body;
}
async function save(body:FormData|Record<string,unknown>) {
  const multipart=body instanceof FormData;
  const result=await fetch(SERVICE_CONFORMITY_API,{method:'POST',credentials:'include',
    body:multipart?body:JSON.stringify(body),headers:multipart?undefined:{'Content-Type':'application/json'}});
  const payload=await result.json().catch(()=>null);
  if(!result.ok||payload?.saved!==true)throw new Error(payload?.error||'No se confirmó el registro.');
}

export function ServiceConformitySignal({legalOnly=false}:{legalOnly?:boolean}) {
  const {data,error}=useSWR(SERVICE_CONFORMITY_API,read,{shouldRetryOnError:false});
  const pilot=data?.pilot;
  if(!pilot||error||(legalOnly&&!(pilot.latest?.outcome==='observed'&&pilot.latest.contractual)))return null;
  return <aside className="flex flex-col gap-2 rounded-md bg-muted/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
    <div><p className="font-medium">Servicio · OC {pilot.orderNumber}</p><p>{pilot.action.label} · {pilot.action.owner}</p></div>
    <Link href={SERVICE_CONFORMITY_PATH} className="text-sm font-medium text-primary underline underline-offset-4">Abrir conformidad del servicio</Link>
  </aside>;
}

export function ServiceConformityWorkspace() {
  const {data,error,isLoading,mutate}=useSWR(SERVICE_CONFORMITY_API,read,{shouldRetryOnError:false});
  const [busy,setBusy]=useState(false),[problem,setProblem]=useState(''),[message,setMessage]=useState('');
  const [outcome,setOutcome]=useState(''),[editing,setEditing]=useState(false);
  const inFlight=useRef(false);
  const retry=useRef<{key:string;id:string;file:File}|null>(null);
  const pilot=data?.pilot;
  async function guarded(run:()=>Promise<void>,done:string) {
    if(inFlight.current)return;
    inFlight.current=true;
    setBusy(true);setProblem('');setMessage('');
    try {await run();setMessage(done);await mutate();}
    catch(e){setProblem(e instanceof Error?e.message:'No se pudo verificar el registro.');}
    finally{inFlight.current=false;setBusy(false);}
  }
  function enroll(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    void guarded(()=>save({orderNumber:form.get('oc'),serviceOnly:form.get('soloServicio')==='on'}),'OC activada. El área solicitante ya puede registrar la conformidad.');
  }
  function record(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!pilot||inFlight.current)return;
    const form=new FormData(event.currentTarget);
    const file=form.get('acta');
    if(!(file instanceof File))return;
    form.set('orderId',pilot.orderId);
    form.set('previousId',pilot.latest?.id??'');
    form.set('contractual',String(outcome==='observed'&&form.get('contractual')==='on'));
    form.set('confirmed',String(form.get('confirmed')==='on'));
    const key=JSON.stringify([...form.entries()].filter(([name])=>name!=='acta'));
    const old=retry.current;
    const equivalent=old&&old.key===key&&old.file.name===file.name&&old.file.size===file.size&&old.file.lastModified===file.lastModified;
    if(!equivalent)retry.current={key,file,id:crypto.randomUUID()};
    form.set('requestId',retry.current!.id);
    void guarded(async()=>{await save(form);retry.current=null;setEditing(false);setOutcome('');},'Conformidad registrada. No se generó recepción ni se aprobó un pago.');
  }
  return <main className="mx-auto max-w-3xl space-y-5">
    <header className="space-y-2">
      <Link href="/dashboard/traspasos" className="text-sm text-muted-foreground underline underline-offset-4">Volver a traspasos</Link>
      <p className="text-xs font-semibold uppercase tracking-wide text-primary">MOTIL · Compras y área solicitante</p>
      <h1 className="text-2xl font-semibold">Conformidad de servicios</h1>
      <p className="text-sm text-muted-foreground">Registra qué se recibió del servicio, quién lo revisó y su acta. No crea entradas de stock ni habilita pagos.</p>
    </header>
    {problem?<p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{problem}</p>:null}
    {message?<p role="status" className="rounded-md bg-muted/50 p-3 text-sm">{message}</p>:null}
    {isLoading?<p role="status" className="text-sm">Verificando expediente…</p>:error?<div role="alert" className="rounded-md bg-muted/50 p-4 text-sm">{error.message} <button className="underline" onClick={()=>void mutate()}>Actualizar</button></div>:
      data?.available===false?<p role="status" className="rounded-md bg-muted/50 p-4 text-sm">El piloto aún no está habilitado. No se pueden registrar conformidades.</p>:
      data&&!pilot?<section className="space-y-3 rounded-lg bg-muted/40 p-4">
        <h2 className="text-base font-semibold">Primer servicio del piloto</h2>
        {data.canEnroll?<form className="space-y-3" onSubmit={enroll}>
          <label className="grid gap-1 text-sm">Folio exacto de la OC en MOTIL<Input name="oc" required maxLength={60} autoComplete="off"/></label>
          <p className="text-xs text-muted-foreground">Debe estar emitida para servicios, con solicitante activo, sin un faltante de materiales asociado, sin recepciones físicas y sin facturas aprobadas. El solicitante será responsable de la revisión.</p>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="soloServicio" required/> Verifiqué que toda la OC corresponde a servicios, sin materiales. Esta OC no podrá seguir el flujo de stock ni la aprobación de facturas de materiales.</label>
          <Button type="submit" disabled={busy}>{busy?'Activando…':'Activar OC de servicio'}</Button>
        </form>:<p className="text-sm text-muted-foreground">Compras aún no ha activado una OC para este piloto.</p>}
      </section>:null}
    {pilot&&<section className="space-y-4 rounded-lg bg-muted/40 p-4">
      <div><h2 className="text-lg font-semibold">OC {pilot.orderNumber}</h2><p className="text-sm text-muted-foreground">Área solicitante · {pilot.receiverName}</p></div>
      <div className="rounded-md bg-card p-3 text-sm">
        <p className="font-semibold">{pilot.action.label}</p><p>Le toca a: {pilot.action.owner}</p>
        <p className="mt-1 text-muted-foreground">{pilot.action.detail}</p>
      </div>
      {pilot.latest&&<div className="space-y-2 rounded-md bg-card p-3 text-sm">
        <p><strong>{SERVICE_OUTCOME_LABELS[pilot.latest.outcome]}</strong> · revisión del {pilot.latest.reviewedOn} por {pilot.receiverName}</p>
        <p className="break-words">{pilot.latest.detail}</p>
        <a href={SERVICE_CONFORMITY_API+'?acta='+encodeURIComponent(pilot.latest.id)} className="font-medium text-primary underline underline-offset-4">Descargar acta PDF</a>
      </div>}
      {data?.canRecord&&pilot.latest&&!editing?<Button type="button" variant="outline" onClick={()=>setEditing(true)}>Registrar nueva revisión</Button>:null}
      {data?.canRecord&&(!pilot.latest||editing)&&<form key={pilot.latest?.id??'first'} onSubmit={record} className="space-y-3 rounded-md bg-card p-3">
        <h3 className="font-semibold">Registrar revisión del servicio</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Resultado<select name="outcome" className="min-h-10 rounded-md bg-muted/40 p-2" required value={outcome} onChange={event=>setOutcome(event.target.value)}><option value="">Selecciona</option><option value="accepted">Conforme</option><option value="partial">Parcial</option><option value="observed">Observado</option></select></label>
          <label className="grid gap-1 text-sm">Fecha de revisión<Input type="date" name="reviewedOn" required min={pilot.issuedOn??undefined}/></label>
        </div>
        <label className="grid gap-1 text-sm">Qué se recibió o qué quedó pendiente<Textarea name="detail" required minLength={8} maxLength={600}/></label>
        {outcome==='observed'&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" name="contractual"/> La observación es contractual y debe revisarla Legal.</label>}
        <label className="grid gap-1 text-sm">Acta PDF (hasta 4 MB)<Input type="file" name="acta" required accept="application/pdf,.pdf"/></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirmed" required/> Confirmo mi revisión y compartir el acta con Compras y Finanzas; Legal accede solo si marco una observación contractual.</label>
        <Button type="submit" disabled={busy}>{busy?'Guardando…':'Registrar conformidad'}</Button>
      </form>}
    </section>}
  </main>;
}
