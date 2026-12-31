'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { AlertTriangle, CheckCircle2, Gauge, QrCode, RefreshCw, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { normalizeSearch, parseReading, qrAssetId, reviewFlags, syncTerrainQueue, type MeterCondition, type OperationalState, type ReadingUnit, type Reference, type TerrainInput } from '@/lib/maintenance/terrain-readings.mjs';
import { listPending, putPending, removeAcknowledged } from '@/lib/maintenance/terrain-readings-offline';

type Asset={id:string;asset_code:string|null;name:string;license_plate:string|null;location:string|null;cost_center_code:string|null;operational_status:string|null;validation_status:string|null};
type Row={id:string;canonical_asset_id:string;captured_by:string;captured_at:string;received_at:string;unit:ReadingUnit;meter_value:number|null;condition:MeterCondition;operational_state:OperationalState;notes:string;reference_value:number|null;reference_at:string|null;review_flags:string[];review_state:'pending'|'validated'|'rejected';review_note:string|null;reviewed_at:string|null};
type Data={scope:string;canCapture:boolean;canReview:boolean;assets:Asset[];rows:Row[];limit:number;total:number;page:number;view:string};
type Detail={references:{h:Reference|null;km:Reference|null};lastMaintenance:{task:string;meter:number}|null};
const ENDPOINT='/api/maintenance/terrain-readings';
const fetcher=async(url:string)=>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  const payload=await response.json().catch(()=>null);
  if(!response.ok) throw Error(payload?.error||'No se pudo conectar con MOTIL.');
  return payload;
};
const unitLabel=(u:ReadingUnit)=>u==='annual'?'Control anual':u==='h'?'Horómetro (h)':'Kilometraje (km)';
const fmt=(n:number|null)=>n==null?'Sin registro':new Intl.NumberFormat('es-CL',{maximumFractionDigits:2}).format(n);
const fecha=(s:string|null)=>s?new Date(s).toLocaleString('es-CL'):'Sin fecha';
const conditions:Record<MeterCondition,string>={normal:'Normal',defective:'Defectuoso',replaced:'Reemplazado o reiniciado',inaccessible:'Inaccesible',not_applicable:'No aplica'};
const states:Record<OperationalState,string>={operative:'Operativo',observations:'Con observaciones',out_of_service:'Fuera de servicio',reserve:'En reserva'};
const flagLabels:Record<string,string>={unit_without_reference:'Unidad sin respaldo previo',annual_with_meter_reference:'Control anual con medidor histórico',meter_condition:'Condición de medidor',operational_state:'Estado requiere atención',meter_decrease:'Lectura inferior',meter_unchanged:'Lectura igual',older_or_same_capture:'Fecha anterior o igual',asset_identity_review:'Identidad requiere revisión',terrain_equal_or_lower:'Igual o inferior a otra captura de terreno',terrain_older_capture:'Fecha anterior o igual a otra captura de terreno'};
const statusLabel:Record<Row['review_state'],string>={pending:'Pendiente de revisión',validated:'Validado como evidencia',rejected:'Rechazado'};
const fieldClass='min-h-12 w-full rounded-md border bg-background px-3 py-2 text-sm';

export function TerrainReadingsPanel(){
  const [view,setView]=useState('');
  const [page,setPage]=useState(1);
  const url=ENDPOINT+'?page='+page+(view?'&view='+encodeURIComponent(view):'');
  const {data,error,mutate}=useSWR<Data>(url,fetcher,{revalidateOnFocus:false,keepPreviousData:true});
  const [online,setOnline]=useState(true);
  const [filter,setFilter]=useState('');
  const [site,setSite]=useState('');
  const [assetId,setAssetId]=useState('');
  const [qr,setQr]=useState('');
  const [unit,setUnit]=useState<ReadingUnit>('h');
  const [condition,setCondition]=useState<MeterCondition>('normal');
  const [state,setState]=useState<OperationalState>('operative');
  const [value,setValue]=useState('');
  const [notes,setNotes]=useState('');
  const [pending,setPending]=useState<TerrainInput[]>([]);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [storageReady,setStorageReady]=useState(false);
  const [reviewId,setReviewId]=useState('');
  const [reviewNote,setReviewNote]=useState('');
  const [reviewBusy,setReviewBusy]=useState(false);
  const syncBusy=useRef(false);
  const scope=data?.scope;
  const scopeRef=useRef(scope);
  scopeRef.current=scope;
  const selected=data?.assets.find(a=>a.id===assetId);
  const {data:detail,error:detailError}=useSWR<Detail>(selected?`${ENDPOINT}?assetId=${selected.id}`:null,fetcher,{revalidateOnFocus:false});
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine);
    update();
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    return ()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};
  },[]);
  useEffect(()=>{
    let active=true;
    setPending([]);setStorageReady(false);
    if(scope) void listPending(scope).then(items=>{if(active){setPending(items);setStorageReady(true);}}).catch(()=>{if(active)setMessage('El dispositivo no permite guardar la cola local. No registres hasta recuperar el acceso.');});
    return ()=>{active=false;};
  },[scope]);

  const flush=useCallback(async()=>{
    if(!scope||!data?.canCapture||!navigator.onLine||syncBusy.current) return;
    syncBusy.current=true;
    try {
      const items=await listPending(scope);
      const {count,blocked}=await syncTerrainQueue(items,scope,{
        isCurrent:()=>scopeRef.current===scope&&navigator.onLine,
        send:async item=>{
          const response=await fetch(ENDPOINT,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},
            body:JSON.stringify(item)});
          const payload=await response.json().catch(()=>null);
          return {ok:response.ok,status:response.status,receipt:payload?.receipt};
        },
        remove:removeAcknowledged,
      });
      if(scopeRef.current===scope){
        setPending(await listPending(scope));
        if(count) await mutate();
        if(count||blocked) setMessage(`${count} sincronizada(s) para revisión.${blocked?' Hay registros sin confirmar; se conservan en este dispositivo.':''}`);
      }
    }catch{
      if(scopeRef.current===scope) setMessage('Sin confirmación del servidor. Las capturas pendientes siguen en este dispositivo.');
    }finally{syncBusy.current=false;}
  },[scope,data?.canCapture,mutate]);
  useEffect(()=>{if(online&&storageReady)void flush();},[online,storageReady,flush]);

  const locations=Array.from(new Set(data?.assets.map(a=>a.location).filter((v):v is string=>!!v))).sort((a,b)=>a.localeCompare(b,'es'));
  const assets=(data?.assets??[]).filter(a=>(!site||(site==='__unknown'?!a.location:a.location===site))&&
    normalizeSearch([a.asset_code,a.name,a.license_plate].filter(Boolean).join(' ')).includes(normalizeSearch(filter)));
  const prior=unit==='annual'?null:detail?.references[unit]??null;
  const canEnterNumber=unit!=='annual'&&['normal','replaced'].includes(condition);
  const resetFields=()=>{setValue('');setNotes('');setState('operative');setCondition(unit==='annual'?'not_applicable':'normal');};
  function chooseAsset(asset:Asset){setAssetId(asset.id);setFilter('');resetFields();}
  function chooseQr(raw:string){
    const id=qrAssetId(raw,window.location.origin);
    const asset=data?.assets.find(a=>a.id===id);
    if(!asset||asset.validation_status!=='valid'){setMessage('QR no reconocido o identidad pendiente. Busca el equipo por nombre, código o patente.');return;}
    chooseAsset(asset);setQr('');setMessage('Equipo identificado por QR.');
  }
  const readQr=async(file:File)=>{
    try{
      if(file.size>10*1024*1024)throw Error('Imagen QR demasiado grande.');
      const Detector=(window as unknown as {BarcodeDetector?:new(options:{formats:string[]})=>{detect(input:ImageBitmap):Promise<{rawValue:string}[]>}}).BarcodeDetector;
      if(!Detector){setMessage('Tu navegador no escanea QR desde imagen. Pega el código o selecciona el equipo manualmente.');return;}
      const bmp=await createImageBitmap(file);
      try{const found=await new Detector({formats:['qr_code']}).detect(bmp);if(found.length!==1)throw Error('Apunta a un solo código QR.');chooseQr(found[0].rawValue);}
      finally{bmp.close();}
    }catch(cause){setMessage(cause instanceof Error?cause.message:'No se pudo leer el QR. Usa búsqueda manual.');}
  };
  async function save(){
    if(!scope||!selected||!data?.canCapture||!storageReady||busy)return;
    setBusy(true);setMessage('');
    const input:TerrainInput={id:crypto.randomUUID(),assetId:selected.id,scope,unit,condition,state,
      capturedAt:new Date().toISOString(),value:canEnterNumber?value:null,notes};
    try{
      const parsed=parseReading(input);
      if(!parsed)throw Error('Completa los campos y explica las anomalías del medidor o el estado.');
      const refs=detail?.references;
      const flags=reviewFlags(parsed,prior,refs?Object.keys(refs).filter(k=>refs[k as 'h'|'km']!=null):[]);
      const requiresNotes=flags.some(f=>['meter_decrease','meter_unchanged','older_or_same_capture'].includes(f));
      const lastLocal=pending.filter(p=>p.assetId===selected.id&&p.unit===unit&&p.value!==null).at(-1);
      const repeatsLocal=parsed.value!==null&&lastLocal&&parsed.value<=Number(lastLocal.value!.replace(',','.'));
      if((requiresNotes||repeatsLocal)&&!notes.trim())throw Error('Explica la diferencia con la lectura previa o con la captura local.');
      await putPending(input);
      setPending(await listPending(scope));
      resetFields();
      setMessage('Guardado en este dispositivo. Pendiente de confirmación de MOTIL.');
      if(navigator.onLine)await flush();
    }catch(cause){setMessage(cause instanceof Error?cause.message:'No se pudo guardar en el dispositivo.');}
    finally{setBusy(false);}
  }
  async function decide(row:Row,decision:'validated'|'rejected'){
    if(!data?.canReview||reviewNote.trim().length<3||reviewBusy)return;
    setReviewBusy(true);
    try{
      const response=await fetch(ENDPOINT,{method:'PATCH',credentials:'include',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:row.id,decision,note:reviewNote})});
      const payload=await response.json().catch(()=>null);
      if(!response.ok||payload?.receipt?.id!==row.id)throw Error(payload?.error||'Sin confirmación de revisión.');
      setReviewId('');setReviewNote('');setMessage('Decisión registrada. No modifica el horómetro oficial.');
      await mutate();
    }catch(cause){setMessage(cause instanceof Error?cause.message:'No se pudo revisar.');}
    finally{setReviewBusy(false);}
  }
  const displayedName=(id:string)=>{const a=data?.assets.find(x=>x.id===id);return a?[a.asset_code,a.name].filter(Boolean).join(' · '):'Equipo fuera del catálogo activo';};
  const notReady=!data||!scope;
  return <main className="mx-auto max-w-3xl space-y-4 pb-8">
    <header className="space-y-2"><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Mantenimiento · Terreno</p>
      <h1 className="text-2xl font-semibold">Lecturas en terreno</h1>
      <p className="text-sm text-muted-foreground">Horómetro, kilometraje o control anual. Registra una vez; Planificación revisa antes de utilizar la evidencia.</p>
      <div className="flex flex-wrap items-center gap-2"><span className="rounded-full border px-3 py-1 text-xs font-medium">{online?'Con conexión':'Sin señal'}</span><span className="rounded-full border px-3 py-1 text-xs font-medium">{pending.length} por sincronizar</span><Link className="text-xs underline" href="/dashboard/mantenimiento/horometros/registrar">Registrar horómetro oficial</Link></div>
    </header>
    {error&&notReady?<p role="alert" className="rounded-md border p-3 text-sm">{error.message} <Button variant="outline" size="sm" onClick={()=>void mutate()}>Reintentar</Button></p>:null}
    {!online?<div className="flex gap-2 rounded-md border p-3 text-sm"><WifiOff className="h-5 w-5 shrink-0"/>Conserva esta pantalla abierta sin señal. Los registros se guardan localmente y se envían al recuperar conexión. Reabrir totalmente offline aún no está habilitado.</div>:null}
    {message?<div role="status" className="rounded-md border p-3 text-sm">{message}</div>:null}
    {data?.canCapture?<Card><CardHeader><CardTitle className="flex items-center gap-2"><Gauge className="h-5 w-5"/>1. Selecciona el equipo</CardTitle><CardDescription>Catálogo activo de MOTIL. No se asigna una faena ni identidad por aproximación.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <label className="block text-sm font-medium">Faena<select className={fieldClass} value={site} onChange={e=>{setSite(e.target.value);setAssetId('');}}><option value="">Todas las faenas</option>{locations.map(x=><option key={x}>{x}</option>)}<option value="__unknown">Sin ubicación registrada</option></select></label>
        <label className="block text-sm font-medium">Buscar por nombre, código o patente<Input className="min-h-12" value={filter} onChange={e=>{setFilter(e.target.value);setAssetId('');}} placeholder="Ej. camión o patente"/></label>
        <section aria-label="Equipos" className="max-h-56 overflow-y-auto rounded-md border divide-y">
          {assets.length?assets.slice(0,40).map(a=><button type="button" key={a.id} onClick={()=>chooseAsset(a)} aria-pressed={assetId===a.id}
            className={`block min-h-12 w-full px-3 py-2 text-left text-sm ${assetId===a.id?'bg-accent font-medium':''}`}>
            <span>{[a.asset_code,a.name,a.license_plate].filter(Boolean).join(' · ')}</span><span className="block text-xs text-muted-foreground">{a.location||'Sin ubicación registrada'}</span></button>):<p className="p-3 text-sm text-muted-foreground">No se encontraron equipos.</p>}
          {assets.length>40?<p className="p-2 text-xs text-muted-foreground">Mostrando 40 de {assets.length}. Refina la búsqueda.</p>:null}
        </section>
        <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium"><QrCode className="mr-2 inline h-4 w-4"/>Identificar con QR MOTIL</summary><div className="mt-3 flex flex-wrap gap-2"><Input value={qr} onChange={e=>setQr(e.target.value)} placeholder="Pega código o enlace QR"/><Button variant="outline" onClick={()=>chooseQr(qr)}>Identificar</Button>
          <label className="cursor-pointer rounded-md border px-3 py-2 text-sm">Escanear desde cámara<input className="sr-only" type="file" accept="image/*" capture="environment" onChange={e=>{const f=e.target.files?.[0];if(f)void readQr(f);e.target.value='';}}/></label>
          <p className="text-xs text-muted-foreground">No se guarda ninguna imagen. QR del piloto de Ariel requiere conciliación de identidad.</p></div></details>
        {selected?<p className="rounded-md bg-muted p-3 text-sm"><strong>{displayedName(selected.id)}</strong><br/>{selected.location||'Sin ubicación registrada'} · {selected.operational_status||'Estado sin respaldo'}{selected.validation_status!=='valid'?' · Identidad por revisar':''}</p>:null}
      </CardContent></Card>:null}
    {selected&&data?.canCapture?<Card><CardHeader><CardTitle>2. Registra la observación</CardTitle><CardDescription>Lectura anterior de la fuente existente, sin inventar valores.</CardDescription></CardHeader><CardContent className="grid gap-3">
      {detailError?<p className="text-xs text-muted-foreground">Referencia no disponible ahora; se revisará al sincronizar.</p>:null}
      <div className="grid gap-2 sm:grid-cols-2">{(['h','km'] as const).map(u=><div key={u} className="rounded-md border p-3 text-sm"><p className="text-xs text-muted-foreground">{unitLabel(u)} anterior</p><strong>{fmt(detail?.references[u]?.value??null)}</strong><p className="text-xs text-muted-foreground">{detail?.references[u]?.source||'Sin respaldo'} · {fecha(detail?.references[u]?.recordedAt??null)}</p></div>)}</div>
      <p className="text-xs text-muted-foreground">Mayor contador documentado de MP por horas: {detail?.lastMaintenance?`${detail.lastMaintenance.task} · ${fmt(detail.lastMaintenance.meter)} h`:'Sin evidencia disponible'}</p>
      <label className="block text-sm font-medium">Tipo de control<select className={fieldClass} value={unit} onChange={e=>{const next=e.target.value as ReadingUnit;setUnit(next);setCondition(next==='annual'?'not_applicable':'normal');setValue('');}}><option value="h">Horómetro (h)</option><option value="km">Kilometraje (km)</option><option value="annual">Control anual, sin lectura</option></select></label>
      <label className="block text-sm font-medium">Condición de medidor<select className={fieldClass} value={condition} disabled={unit==='annual'} onChange={e=>{setCondition(e.target.value as MeterCondition);setValue('');}}>{Object.entries(conditions).filter(([k])=>unit==='annual'?k==='not_applicable':k!=='not_applicable').map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {canEnterNumber?<label className="block text-sm font-medium">Lectura ({unit})<Input className="min-h-12" value={value} inputMode="decimal" onChange={e=>setValue(e.target.value)} placeholder="Sin separador de miles"/></label>:null}
      {canEnterNumber&&value.trim()&&prior&&Number(value.replace(',','.'))<=prior.value?<p role="alert" className="text-sm text-amber-700"><AlertTriangle className="mr-1 inline h-4 w-4"/>Lectura igual o inferior a la referencia. Explica el motivo.</p>:null}
      <label className="block text-sm font-medium">Estado operacional<select className={fieldClass} value={state} onChange={e=>setState(e.target.value as OperationalState)}>{Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label className="block text-sm font-medium">Observaciones / justificación<textarea className={fieldClass} rows={3} maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
      <Button className="min-h-12" onClick={()=>void save()} disabled={!storageReady||busy}>{busy?'Guardando…':'Guardar lectura'}</Button>
      <p className="text-xs text-muted-foreground">El responsable es el usuario autenticado. Toda observación queda pendiente de revisión.</p>
    </CardContent></Card>:null}
    {scope?<Card><CardHeader><CardTitle className="flex items-center justify-between gap-2">3. Cola del dispositivo<Button variant="outline" size="sm" disabled={!online||!pending.length} onClick={()=>void flush()}><RefreshCw className="mr-1 h-4 w-4"/>Sincronizar</Button></CardTitle></CardHeader>
      <CardContent className="space-y-2">{pending.length?pending.map(p=><div key={p.id} className="rounded-md border p-3 text-sm"><strong>{displayedName(p.assetId)}</strong><p>{p.value??'Sin lectura'} · {unitLabel(p.unit)} · {fecha(p.capturedAt)}</p><small>Pendiente de confirmación del servidor</small></div>):<p className="text-sm text-muted-foreground">No hay capturas pendientes en este dispositivo.</p>}</CardContent></Card>:null}
    {data?<Card><CardHeader><CardTitle>{data.canReview?'Bandeja de Planificación':'Mis capturas enviadas'}</CardTitle><CardDescription>{data.total} observaciones en este estado. Validar evidencia no actualiza el contador ni el maestro.</CardDescription></CardHeader><CardContent className="space-y-2">
      <div className="flex items-center justify-between gap-2"><label className="text-sm">Estado<select className={fieldClass} aria-label="Filtrar estado de observaciones" value={view||data.view} onChange={e=>{setPage(1);setView(e.target.value);}}><option value="all">Todas</option><option value="pending">Pendientes</option><option value="validated">Validadas</option><option value="rejected">Rechazadas</option></select></label><span className="text-xs text-muted-foreground">Página {data.page}</span></div>
      {!data.rows.length?<p className="text-sm text-muted-foreground">No hay capturas recibidas.</p>:data.rows.map(row=><article key={row.id} className="rounded-md border p-3 text-sm space-y-2"><div className="flex flex-wrap gap-2 justify-between"><strong>{displayedName(row.canonical_asset_id)}</strong><span className="text-xs">{row.review_state==='validated'?<CheckCircle2 className="inline h-3.5 w-3.5 mr-1"/>:null}{statusLabel[row.review_state]}</span></div>
        <p>{fmt(row.meter_value)} · {unitLabel(row.unit)} · {fecha(row.captured_at)}</p><p>{conditions[row.condition]} • {states[row.operational_state]}</p>
        {row.notes?<p className="whitespace-pre-wrap break-words">{row.notes}</p>:null}
        {row.review_flags.length?<p className="text-xs text-amber-700">{row.review_flags.map(k=>flagLabels[k]||'Revisión necesaria').join(' · ')}</p>:null}
        {row.review_note?<p className="text-xs">Motivo: {row.review_note}</p>:null}
        {data.canReview&&row.review_state==='pending'&&data.scope.split(':')[1]!==row.captured_by?reviewId===row.id?<div className="space-y-2"><Input value={reviewNote} onChange={e=>setReviewNote(e.target.value)} placeholder="Motivo de decisión"/><div className="flex flex-wrap gap-2"><Button disabled={reviewBusy||reviewNote.trim().length<3} onClick={()=>void decide(row,'validated')}>Validar evidencia</Button><Button variant="destructive" disabled={reviewBusy||reviewNote.trim().length<3} onClick={()=>void decide(row,'rejected')}>Rechazar</Button><Button variant="ghost" onClick={()=>{setReviewId('');setReviewNote('');}}>Cancelar</Button></div></div>:<Button variant="outline" size="sm" onClick={()=>{setReviewId(row.id);setReviewNote('');}}>Revisar</Button>:null}
      </article>)}
      <div className="flex justify-between gap-2"><Button variant="outline" size="sm" disabled={page<=1} onClick={()=>setPage(p=>Math.max(1,p-1))}>Anterior</Button><Button variant="outline" size="sm" disabled={page*data.limit>=data.total} onClick={()=>setPage(p=>p+1)}>Siguiente</Button></div>
    </CardContent></Card>:null}
    {!data&&!error?<p role="status" className="text-sm text-muted-foreground">Cargando catálogo y permisos...</p>:null}
  </main>;
}
