'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';

const sources=[['accounting','Asientos contables'],['invoice','Facturas'],['order','Órdenes de compra'],['asset_cost','Costos de activos']] as const;
type Kind=typeof sources[number][0];
type Project={id:string;name:string};
type Candidate={budget_version:number|null;projects:Project[]};
type Review={id:string;revision:number;decision:string;review_reference:string;reviewed_at:string;source_document_id:string|null};
type Evidence={record_key:string;line_key:string;external_id:string;source_id?:string;source_date:string;folio?:string;currency?:string;source_total?:string;source_net?:string;nominal_lines?:string;status:string;eligible:boolean;candidate:Candidate;fingerprint:string;review_state:string;last_review:Review|null;center_code?:string;center_name?:string;supplier?:string;supplier_rut?:string;account_number?:string;account_name?:string;debit?:string;credit?:string;document_hint?:string;line_count?:number;journal_line_count?:number;journal_debit?:string;journal_credit?:string;trace_count?:number;covered_items?:number;trace_status?:string;order_evidence?:Evidence;canonical_order_id?:string;source_reference?:string;asset_code?:string;source_payload_hash?:string};
type Workspace={can_edit:boolean;assignment_enabled:false;official_close_enabled:false;rows:Evidence[];total:number;scope_total:number;unscoped_total:number;status_counts:Record<string,number>;review_counts:Record<string,number>;projects:Project[];documents:{id:string;original_name:string}[]};
const status:Record<string,string>={
  identity_missing:'Identidad documental incompleta',duplicate_identity:'Identidad duplicada o ambigua',missing_lines:'Sin partidas de origen',line_conflict:'Partidas inconsistentes',metadata_missing:'Moneda o monto no verificable',amount_difference:'Diferencia entre cabecera y partidas',canonical_ambiguous:'OC canónica ausente o ambigua',canonical_conflict:'Diferencia con OC canónica',center_ambiguous:'Centro de costos no resuelto',document_consistent:'Coincidencia documental',trace_missing:'Sin traza nativa',trace_incomplete:'Traza parcial o inconsistente',trace_split:'Traza a varias OC',trace_over_quantity:'Ítem con facturación potencialmente excedida',exact_item_chain:'Vínculo nativo por ítem',order_gap:'OC vinculada con excepciones',journal_detail_missing:'Sin detalle contable nativo',journal_not_approved:'Asiento no aprobado',journal_conflict:'Asiento descuadrado o inconsistente',journal_line_consistent:'Línea contable consistente',asset_evidence_only:'Activo: evidencia complementaria',
};
const reviewLabel:Record<string,string>={pending:'Pendiente',observed:'Observación registrada',returned:'Excepción por resolver',stale:'Fuente o respaldo modificado'};
const field='mt-1 block w-full min-h-10 rounded-md border bg-background px-3 py-2 text-sm';
const panel='rounded-xl bg-muted/40 p-4 sm:p-5';
const fmt=(v?:string|null,currency?:string|null)=>{
  if(v==null||! /^-?\d+(\.\d+)?$/.test(v))return 'No disponible';
  const [whole,fraction]=v.split('.');
  return (currency==='CLP'?'$ ':currency?currency+' ':'')+(whole==='-0'?'-0':BigInt(whole).toLocaleString('es-CL'))+(fraction&&/[^0]/.test(fraction)?','+fraction.replace(/0+$/,''):'');
};
const label=(v:string)=>status[v]??v;
const documentGetDetail=()=>globalThis.document.getElementById('recon-detail');
function Details({row,kind}:{row:Evidence;kind:Kind}){
  const items:[string,string|undefined|null][]=[
    ['Registro nativo',row.external_id],['Identificador de fuente',row.source_id],['Registro MOTIL',row.record_key],['Partida',row.line_key||null],
    ['Proveedor',row.supplier],['RUT normalizado',row.supplier_rut],['Cuenta',row.account_number&&[row.account_number,row.account_name].filter(Boolean).join(' · ')],
    ['Documento libre (no es un enlace)',row.document_hint],['Centro canónico',[row.center_code,row.center_name].filter(Boolean).join(' · ')],
    ['Líneas de origen',row.line_count?.toString()??row.journal_line_count?.toString()],['Debe',row.debit==null?null:fmt(row.debit,row.currency)],['Haber',row.credit==null?null:fmt(row.credit,row.currency)],
    ['Neto documental',row.source_net==null?null:fmt(row.source_net,row.currency)],['Neto de partidas',row.nominal_lines==null?null:fmt(row.nominal_lines,row.currency)],
    ['Debe asiento',row.journal_debit==null?null:fmt(row.journal_debit,'CLP')],['Haber asiento',row.journal_credit==null?null:fmt(row.journal_credit,'CLP')],
    ['Traza nativa',row.trace_status?label(row.trace_status):null],['Ítems cubiertos',row.covered_items==null?null:String(row.covered_items)+' / '+String(row.line_count??'—')],
    ['OC nativa',row.order_evidence?.external_id],['Estado OC',row.order_evidence?label(row.order_evidence.status):null],['OC canónica',row.canonical_order_id??row.order_evidence?.canonical_order_id],
    ['Activo',row.asset_code],['Referencia de origen',row.source_reference],['Huella fuente',row.source_payload_hash],
  ];
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">{kind==='accounting'?'La diferencia debe/haber de una línea no determina por sí sola si es un costo, activo o gasto.':'El monto de origen es evidencia, no costo real ni compromiso abierto.'}</p>
    <dl className="grid gap-3 sm:grid-cols-2">{items.filter(([,v])=>v!=null&&v!=='').map(([k,v])=><div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-all text-sm">{v}</dd></div>)}</dl>
    {row.last_review&&<div className="rounded-md bg-background p-3 text-sm"><p className="font-medium">Última revisión · r{row.last_review.revision}</p><p>{row.last_review.review_reference}</p><p className="mt-1 text-xs text-muted-foreground">{row.last_review.reviewed_at.slice(0,10)} · {row.last_review.source_document_id?'Con respaldo identificado':'Sin respaldo adjunto'}</p></div>}
  </div>;
}

export default function Reconciliation(){
  const [ready,setReady]=useState(false),[month,setMonth]=useState(''),[kind,setKind]=useState<Kind>('accounting'),[project,setProject]=useState(''),[filter,setFilter]=useState('all'),[offset,setOffset]=useState(0),[reload,setReload]=useState(0);
  const [data,setData]=useState<Workspace|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [selected,setSelected]=useState<Evidence|null>(null),[decision,setDecision]=useState('returned'),[reference,setReference]=useState(''),[document,setDocument]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    const q=new URLSearchParams(window.location.search),m=q.get('period'),p=q.get('project');
    const current=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit'}).format(new Date());
    setMonth(m&&/^\d{4}-(0[1-9]|1[0-2])$/.test(m)?m:current);
    if(p&&/^[a-f0-9-]{36}$/i.test(p))setProject(p);
    setReady(true);
  },[]);
  useEffect(()=>{
    if(!ready||!month)return;
    const controller=new AbortController();let active=true;
    setError('');setLoading(true);setSelected(null);
    const query=new URLSearchParams({period:month+'-01',kind,filter,offset:String(offset)});if(project)query.set('project',project);
    fetch('/api/project-control/reconciliation?'+query,{cache:'no-store',credentials:'include',signal:controller.signal})
      .then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'No se pudo cargar.');if(d.assignment_enabled!==false||d.official_close_enabled!==false||!Array.isArray(d.rows)||!Array.isArray(d.projects)||!Array.isArray(d.documents))throw Error('Respuesta de conciliación no válida.');if(active)setData(d);})
      .catch(e=>{if(active){setData(null);setError(e instanceof Error?e.message:'No se pudo cargar.');}})
      .finally(()=>{if(active)setLoading(false)});
    return()=>{active=false;controller.abort()};
  },[ready,month,kind,project,filter,offset,reload]);
  function open(row:Evidence){setSelected(row);setDecision(row.eligible?'observed':'returned');setReference('');setDocument('');setMessage('');}
  useEffect(()=>{if(selected)documentGetDetail()?.scrollIntoView({block:'start',behavior:'smooth'})},[selected]);
  async function save(){
    if(!selected||!data?.can_edit||loading||busy||!reference.trim())return;
    setBusy(true);setError('');setMessage('');
    try{
      const response=await fetch('/api/project-control/reconciliation',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({period:month+'-01',kind,record_key:selected.record_key,line_key:selected.line_key,fingerprint:selected.fingerprint,expected_review_id:selected.last_review?.id??null,decision,reference,document_id:document||null})});
      const result=await response.json();if(!response.ok)throw Error(result.error||'No se pudo guardar.');
      setMessage('Revisión registrada. La imputación y el cierre oficial permanecen bloqueados.');setSelected(null);setReload(v=>v+1);
    }catch(e){setError(e instanceof Error?e.message:'No se pudo guardar.')}finally{setBusy(false)}
  }
  return <main className="mx-auto max-w-[1600px] space-y-5 pb-10">
    <header><div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold tracking-tight">Conciliación por proyecto</h1><Link href="/dashboard/finanzas/cierre-mensual" className="text-sm font-medium underline underline-offset-4">Cierre mensual</Link></div><p className="mt-1 text-sm text-muted-foreground">Diagnóstico automático de Laudus y fuentes canónicas. Propuestas y excepciones, sin imputación definitiva.</p></header>
    <section className={panel+' space-y-4'}><div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm">Período<input type="month" min="2019-01" max="2100-12" value={month} disabled={busy} className={field} onChange={e=>{if(e.target.value){setMonth(e.target.value);setOffset(0)}}}/></label>
      <label className="text-sm">Proyecto propuesto<select className={field} value={project} disabled={busy} onChange={e=>{setProject(e.target.value);setOffset(0)}}><option value="">Todos los registros</option>{project&&!data?.projects.some(p=>p.id===project)&&<option value={project}>Proyecto seleccionado</option>}{data?.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="text-sm">Estado<select className={field} value={filter} disabled={busy} onChange={e=>{setFilter(e.target.value);setOffset(0)}}><option value="all">Todos</option><option value="pending">Pendientes y excepciones</option><option value="eligible">Coincidencias consistentes por revisar</option><option value="stale">Fuente modificada</option><option value="reviewed">Con observación registrada</option></select></label>
    </div><nav className="flex flex-wrap gap-2" aria-label="Fuentes de conciliación">{sources.map(([key,name])=><Button key={key} type="button" variant={kind===key?'default':'secondary'} disabled={busy} aria-pressed={kind===key} onClick={()=>{setKind(key);setOffset(0)}}>{name}</Button>)}</nav></section>
    <div role="status" aria-live="polite">{loading&&<p className="text-sm text-muted-foreground">Evaluando registros del período…</p>}{message&&<p className="rounded-md bg-muted p-3 text-sm">{message}</p>}{error&&<div className="rounded-md bg-destructive/10 p-3 text-sm">{error} <Button variant="outline" size="sm" onClick={()=>setReload(n=>n+1)} disabled={busy}>Actualizar</Button></div>}</div>
    {!loading&&data&&<>
      <div className="grid gap-3 sm:grid-cols-3">{[['Registros en alcance',data.scope_total],['Sin revisión o por resolver',(data.review_counts.pending??0)+(data.review_counts.returned??0)+(data.review_counts.stale??0)],['Observaciones registradas',data.review_counts.observed??0]].map(([name,n])=><div key={name} className={panel}><p className="text-sm text-muted-foreground">{name}</p><p className="mt-1 text-2xl tabular-nums font-medium">{Number(n).toLocaleString('es-CL')}</p></div>)}</div>
      <section className={panel}><h2 className="font-medium">Resultados del diagnóstico</h2><p className="mt-1 text-xs text-muted-foreground">Solo registros observados al corte del período. Sin sumas de costos, facturas u órdenes. {project?data.unscoped_total-data.scope_total+' registros quedan fuera del filtro de propuesta; revisa todos para ver los casos sin proyecto.':''}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(data.status_counts).map(([key,n])=><div key={key} className="flex justify-between gap-2 rounded-md bg-background px-3 py-2 text-sm"><span>{label(key)}</span><span className="tabular-nums">{n.toLocaleString('es-CL')}</span></div>)}</div>
      </section>
      <section className="space-y-2"><div className="flex items-center justify-between gap-2"><h2 className="font-medium">Registros de origen</h2><span className="text-xs text-muted-foreground">{data.total?offset+1:0}–{Math.min(offset+data.rows.length,data.total)} de {data.total.toLocaleString('es-CL')}</span></div>
        {data.rows.length===0?<p className={panel+' text-sm'}>No hay registros para este filtro. No equivale a costo cero.</p>:data.rows.map(row=><article key={row.record_key+':'+row.line_key} className={panel+' grid gap-3 lg:grid-cols-[1.2fr_1fr_1fr_auto] lg:items-center'}><div className="min-w-0"><p className="font-medium break-words">{row.folio||row.external_id}{row.line_key?' · '+row.line_key:''}</p><p className="text-xs text-muted-foreground">{row.source_date} · {row.supplier||row.account_name||row.asset_code||'Origen'}</p><p className="mt-1 text-sm tabular-nums">{fmt(row.source_total,row.currency)}</p></div><div><p className="text-sm font-medium">{label(row.status)}</p><p className="text-xs text-muted-foreground">{reviewLabel[row.review_state]??row.review_state}</p></div><div><p className="text-xs text-muted-foreground">Proyecto sugerido · no imputado</p><p className="text-sm">{row.eligible&&row.candidate.projects.length?row.candidate.projects.map(p=>p.name).join(' / '):'Sin propuesta verificable'}</p>{row.candidate.budget_version!=null&&<p className="text-xs text-muted-foreground">Presupuesto V{row.candidate.budget_version}</p>}</div><Button variant="outline" disabled={busy} onClick={()=>open(row)}>{data.can_edit?'Revisar':'Ver detalle'}</Button></article>)}
        <div className="flex justify-end gap-2"><Button variant="outline" disabled={offset===0||busy} onClick={()=>setOffset(n=>Math.max(0,n-50))}>Anterior</Button><Button variant="outline" disabled={offset+50>=data.total||busy} onClick={()=>setOffset(n=>n+50)}>Siguiente</Button></div>
      </section>
      {selected&&<section className={panel+' space-y-4'} id="recon-detail" aria-label="Detalle de conciliación"><div className="flex justify-between gap-3"><h2 className="font-medium">Detalle · {selected.folio||selected.external_id}</h2><Button size="sm" variant="ghost" disabled={busy} onClick={()=>setSelected(null)}>Cerrar</Button></div><Details row={selected} kind={kind}/>
        {data.can_edit&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void save()}}><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Acción<select className={field} value={decision} disabled={busy} onChange={e=>setDecision(e.target.value)}><option value="observed">Registrar observación</option><option value="returned">Marcar excepción por resolver</option></select></label><label className="text-sm">Respaldo (opcional)<select className={field} value={document} disabled={busy} onChange={e=>setDocument(e.target.value)}><option value="">Sin documento</option>{data.documents.map(d=><option key={d.id} value={d.id}>{d.original_name}</option>)}</select></label></div><label className="text-sm">Observación o corrección requerida<textarea className={field} maxLength={500} required value={reference} disabled={busy} onChange={e=>setReference(e.target.value)} rows={3}/></label><Button type="submit" disabled={busy||!reference.trim()}>{busy?'Guardando…':'Registrar revisión'}</Button></form>}
      </section>}
    </>}
  </main>
}
