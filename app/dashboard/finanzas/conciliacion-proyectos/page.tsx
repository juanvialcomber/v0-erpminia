'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {ArrowRight,CheckCircle2,AlertCircle,LockKeyhole,RefreshCw,Search,SlidersHorizontal,ChevronRight} from 'lucide-react';
import {Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle} from '@/components/ui/sheet';
import {Button} from '@/components/ui/button';
import {sourceLineDifference} from '@/lib/project-control/reconciliation-presentation.mjs';
import {findReconciliationFolio,FOLIO_MAX_PAGES,RECONCILIATION_PAGE_SIZE} from '@/lib/project-control/reconciliation-folio-lookup.mjs';

import {sharedProjectHref} from '@/lib/project-control/project-review-links.mjs';
import {financeLaudusCaseHref} from '@/lib/finance/laudus-case-navigation.mjs';
import {readReconciliationScope,reconciliationScopeSearch} from '@/lib/project-control/reconciliation-view-scope.mjs';

const sources=[['accounting','Asientos contables'],['invoice','Facturas'],['order','Órdenes de compra'],['asset_cost','Costos de activos']] as const;
type Kind=typeof sources[number][0];
type Project={id:string;name:string};
type Candidate={budget_version:number|null;projects:Project[]};
type Review={id:string;revision:number;decision:string;review_reference:string;reviewed_at:string;source_document_id:string|null};
type Evidence={record_key:string;line_key:string;external_id:string;source_id?:string;source_date:string;folio?:string;currency?:string;source_total?:string;source_net?:string;nominal_lines?:string;status:string;eligible:boolean;candidate:Candidate;fingerprint:string;review_state:string;last_review:Review|null;center_code?:string;center_name?:string;supplier?:string;supplier_rut?:string;account_number?:string;account_name?:string;debit?:string;credit?:string;document_hint?:string;line_count?:number;journal_line_count?:number;journal_debit?:string;journal_credit?:string;trace_count?:number;covered_items?:number;trace_status?:string;order_evidence?:Evidence;canonical_order_id?:string;source_reference?:string;asset_code?:string;source_payload_hash?:string};
type FolioResult={matches:Evidence[];examined:number;total:number;complete:boolean};
type Workspace={can_edit:boolean;assignment_enabled:false;official_close_enabled:false;rows:Evidence[];total:number;scope_total:number;unscoped_total:number;status_counts:Record<string,number>;review_counts:Record<string,number>;projects:Project[];documents:{id:string;original_name:string}[]};
const status:Record<string,string>={
  identity_missing:'Identidad documental incompleta',duplicate_identity:'Identidad duplicada o ambigua',missing_lines:'Sin partidas de origen',line_conflict:'Partidas inconsistentes',metadata_missing:'Moneda o monto no verificable',amount_difference:'Diferencia entre cabecera y partidas',canonical_ambiguous:'OC canónica ausente o ambigua',canonical_conflict:'Diferencia con OC canónica',center_ambiguous:'Centro de costos no resuelto',document_consistent:'Coincidencia documental',trace_missing:'Sin traza nativa',trace_incomplete:'Traza parcial o inconsistente',trace_split:'Traza a varias OC',trace_over_quantity:'Ítem con facturación potencialmente excedida',exact_item_chain:'Vínculo nativo por ítem',order_gap:'OC vinculada con excepciones',journal_detail_missing:'Sin detalle contable nativo',journal_not_approved:'Asiento no aprobado',journal_conflict:'Asiento descuadrado o inconsistente',journal_line_consistent:'Línea contable consistente',asset_evidence_only:'Activo: evidencia complementaria',
};
const reviewLabel:Record<string,string>={pending:'Pendiente',observed:'Observación registrada',returned:'Excepción por resolver',stale:'Fuente o respaldo modificado'};
const field='mt-1.5 block w-full min-h-10 rounded-md bg-muted/70 px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50';
const panel='rounded-lg bg-muted/45 p-4 sm:p-5';
const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const fmt=(v?:string|null,currency?:string|null)=>{
  if(v==null||! /^-?\d+(\.\d+)?$/.test(v))return 'No disponible';
  const [whole,fraction]=v.split('.');
  return (currency==='CLP'?'$ ':currency?currency+' ':'')+(whole==='-0'?'-0':BigInt(whole).toLocaleString('es-CL'))+(fraction&&/[^0]/.test(fraction)?','+fraction.replace(/0+$/,''):'');
};
const label=(v:string)=>status[v]??v;
const count=(n:number)=>n.toLocaleString('es-CL');
function SourceStatus({row}:{row:Evidence}){
  const Icon=row.eligible?CheckCircle2:AlertCircle;
  return <div className="flex items-start gap-2">
    <Icon aria-hidden="true" className={`mt-0.5 size-3.5 shrink-0 ${row.eligible?'text-secondary':'text-primary'}`}/>
    <div className="min-w-0"><p className="text-sm font-medium leading-snug">{label(row.status)}</p><p className="mt-1 text-xs text-muted-foreground">{reviewLabel[row.review_state]??row.review_state}</p></div>
  </div>;
}
function Proposal({row,links=false}:{row:Evidence;links?:boolean}){
  const candidates=row.eligible?row.candidate.projects:[];
  return <div className="min-w-0">
    {candidates.length===0?<p className="text-sm text-muted-foreground">Sin propuesta verificable</p>:<><p className="break-words text-sm font-medium">{candidates.map(p=>p.name).join(' / ')}</p><p className="mt-1 text-xs text-muted-foreground">{candidates.length>1?'Centro compartido · requiere revisión':'Propuesta, no imputación'}{row.candidate.budget_version!=null?' · V'+row.candidate.budget_version:''}</p></>}
    {links&&candidates.length?<div className="mt-2 flex flex-col gap-1">
      {candidates.map(p=>{
        const href=sharedProjectHref('finance',p.id);
        return href?<Link key={p.id} href={href} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-muted px-3 text-xs font-medium outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-primary">
          Ver en cartera: {p.name} <ArrowRight className="size-4 shrink-0" aria-hidden="true"/>
        </Link>:null;
      })}
    </div>:null}
  </div>;
}
function AmountComparison({row}:{row:Evidence}){
  const difference=sourceLineDifference(row.nominal_lines,row.source_net);
  if(difference===null)return null;
  return <section aria-label="Comparación del neto" className="space-y-2 rounded-lg bg-muted/65 p-4">
    <h3 className="font-heading text-sm font-medium">Neto de origen y detalle</h3>
    <dl className="grid grid-cols-2 gap-3">
      <div><dt className="text-xs text-muted-foreground">Neto documental</dt><dd className="mt-1 break-all text-sm font-medium tabular-nums">{fmt(row.source_net,row.currency)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Suma de partidas</dt><dd className="mt-1 break-all text-sm font-medium tabular-nums">{fmt(row.nominal_lines,row.currency)}</dd></div>
    </dl>
    <p className={`rounded-md px-2.5 py-1.5 text-xs ${difference==='0'?'bg-background/80':'bg-amber-100 text-amber-950 dark:bg-amber-400/15 dark:text-amber-200'}`}>Diferencia (partidas − neto): <strong className="tabular-nums">{fmt(difference,row.currency)}</strong></p>
    <p className="text-xs leading-5 text-muted-foreground">Comparación del documento, no un ajuste contable.</p>
  </section>;
}
function Details({row,kind,caseHref}:{row:Evidence;kind:Kind;caseHref:string|null}){
  const comparisonAvailable=sourceLineDifference(row.nominal_lines,row.source_net)!==null;
  const amountFallback:[string,string|null][]=comparisonAvailable?[]:[['Neto documental',row.source_net==null?null:fmt(row.source_net,row.currency)],['Neto de partidas',row.nominal_lines==null?null:fmt(row.nominal_lines,row.currency)]];
  const items:[string,string|undefined|null][]=[
    ['Registro nativo',row.external_id],['Identificador de fuente',row.source_id],['Registro MOTIL',row.record_key],['Partida',row.line_key||null],
    ['Proveedor',row.supplier],['RUT normalizado',row.supplier_rut],['Cuenta',row.account_number&&[row.account_number,row.account_name].filter(Boolean).join(' · ')],
    ['Documento libre (no es un enlace)',row.document_hint],['Centro canónico',[row.center_code,row.center_name].filter(Boolean).join(' · ')],
    ['Líneas de origen',row.line_count?.toString()??row.journal_line_count?.toString()],['Debe',row.debit==null?null:fmt(row.debit,row.currency)],['Haber',row.credit==null?null:fmt(row.credit,row.currency)],
    ...amountFallback,
    ['Debe asiento',row.journal_debit==null?null:fmt(row.journal_debit,'CLP')],['Haber asiento',row.journal_credit==null?null:fmt(row.journal_credit,'CLP')],
    ['Traza nativa',row.trace_status?label(row.trace_status):null],['Ítems cubiertos',row.covered_items==null?null:String(row.covered_items)+' / '+String(row.line_count??'—')],
    ['OC nativa',row.order_evidence?.external_id],['Estado OC',row.order_evidence?label(row.order_evidence.status):null],['OC canónica',row.canonical_order_id??row.order_evidence?.canonical_order_id],
    ['Activo',row.asset_code],['Referencia de origen',row.source_reference],['Huella fuente',row.source_payload_hash],
  ];
  return <div className="space-y-3">
    {caseHref&&row.status!=='duplicate_identity'&&row.status!=='identity_missing'?
      <Link href={caseHref}
        className="inline-flex min-h-11 items-center gap-2 rounded-md bg-muted px-3 text-sm font-medium outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-primary">
        {kind==='invoice'?'Ver órdenes vinculadas en Compras':'Abrir ficha de esta OC'} <ArrowRight aria-hidden="true" className="size-4"/>
      </Link>:null}
    <p className="text-sm text-muted-foreground">{kind==='accounting'?'La diferencia debe/haber de una línea no determina por sí sola si es un costo, activo o gasto.':'El monto de origen es evidencia, no costo real ni compromiso abierto.'}</p>
    <dl className="grid gap-3 sm:grid-cols-2">{items.filter(([,v])=>v!=null&&v!=='').map(([k,v])=><div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-all text-sm">{v}</dd></div>)}</dl>
    {row.last_review&&<div className="rounded-md bg-background p-3 text-sm"><p className="font-medium">Última revisión · r{row.last_review.revision}</p><p>{row.last_review.review_reference}</p><p className="mt-1 text-xs text-muted-foreground">{row.last_review.reviewed_at.slice(0,10)} · {row.last_review.source_document_id?'Con respaldo identificado':'Sin respaldo adjunto'}</p></div>}
  </div>;
}

export default function Reconciliation(){
  const [ready,setReady]=useState(false),[month,setMonth]=useState(''),[kind,setKind]=useState<Kind>('accounting'),[project,setProject]=useState(''),[filter,setFilter]=useState('all'),[offset,setOffset]=useState(0),[reload,setReload]=useState(0);
  const [data,setData]=useState<Workspace|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [pageQuery,setPageQuery]=useState('');
  const [folio,setFolio]=useState(''),[folioBusy,setFolioBusy]=useState(false),[folioError,setFolioError]=useState('');
  const [folioResult,setFolioResult]=useState<FolioResult|null>(null);
  const folioController=useRef<AbortController|null>(null);
  const reviewFilter=useRef<HTMLSelectElement>(null);
  const lastTrigger=useRef<HTMLButtonElement|null>(null);
  const [selected,setSelected]=useState<Evidence|null>(null),[decision,setDecision]=useState('returned'),[reference,setReference]=useState(''),[document,setDocument]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    const current=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit'}).format(new Date());
    const scope=readReconciliationScope(window.location.search,current);
    setMonth(scope.period);setProject(scope.project);setKind(scope.source as Kind);setFilter(scope.filter);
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
  useEffect(()=>()=>{
    folioController.current?.abort();
    folioController.current=null;
  },[]);
  const canFindFolio=kind==='invoice'||kind==='order';
  function clearFolio(){
    folioController.current?.abort();
    folioController.current=null;
    setFolioBusy(false);setFolioError('');setFolioResult(null);
  }
  function changeScope(next: Partial<{period:string;source:Kind;project:string;filter:string}>){
    const scope={period:month,source:kind,project,filter,...next};
    if(scope.period===month&&scope.source===kind&&scope.project===project&&scope.filter===filter)return;
    clearFolio();setFolio('');setPageQuery('');setOffset(0);setLoading(true);
    setMonth(scope.period);setKind(scope.source);setProject(scope.project);setFilter(scope.filter);
    const url=new URL(window.location.href);
    url.search=reconciliationScopeSearch(url.search,scope);
    if(url.href!==window.location.href)window.history.replaceState(null,'',url);
  }
  async function findFolio(){
    if(!canFindFolio||!folio.trim()||!data||folioBusy||busy||loading)return;
    const controller=new AbortController();
    folioController.current=controller;
    setFolioBusy(true);setFolioError('');setFolioResult(null);
    try{
      const result=await findReconciliationFolio(folio,async pageOffset=>{
        if(pageOffset===offset)return {rows:data.rows,total:data.total};
        const query=new URLSearchParams({period:month+'-01',kind,filter,offset:String(pageOffset)});if(project)query.set('project',project);
        const response=await fetch('/api/project-control/reconciliation?'+query,{cache:'no-store',credentials:'include',signal:controller.signal});
        if(!response.ok)throw new Error('No fue posible terminar la búsqueda. No se puede concluir que falte el folio.');
        const page=await response.json() as Workspace;
        if(page.assignment_enabled!==false||page.official_close_enabled!==false)throw new Error('Respuesta de conciliación no válida.');
        return {rows:page.rows,total:page.total};
      },controller.signal);
      if(!controller.signal.aborted)setFolioResult(result);
    }catch(error){if(!controller.signal.aborted)setFolioError(error instanceof Error?error.message:'La búsqueda no se completó.');}
    finally{if(folioController.current===controller){setFolioBusy(false);folioController.current=null;}}
  }
  function open(row:Evidence,trigger:HTMLButtonElement){lastTrigger.current=trigger;setSelected(row);setDecision(row.eligible?'observed':'returned');setReference('');setDocument('');setMessage('');}
  async function save(){
    if(!selected||!data?.can_edit||loading||busy||!reference.trim())return;
    setBusy(true);setError('');setMessage('');
    try{
      const response=await fetch('/api/project-control/reconciliation',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({period:month+'-01',kind,record_key:selected.record_key,line_key:selected.line_key,fingerprint:selected.fingerprint,expected_review_id:selected.last_review?.id??null,decision,reference,document_id:document||null})});
      const result=await response.json();if(!response.ok)throw Error(result.error||'No se pudo guardar.');
      clearFolio();setMessage('Revisión registrada. La imputación y el cierre oficial permanecen bloqueados.');setSelected(null);setReload(v=>v+1);
    }catch(e){setError(e instanceof Error?e.message:'No se pudo guardar.')}finally{setBusy(false)}
  }
  const consistent=(data?.status_counts.document_consistent??0)+(data?.status_counts.journal_line_consistent??0);
  const pending=(data?.review_counts.pending??0)+(data?.review_counts.returned??0)+(data?.review_counts.stale??0);
  const query=normalize(pageQuery.trim());
  const visibleRows=data?.rows.filter(row=>!query||[row.folio,row.external_id,row.supplier,row.account_name,row.asset_code].some(value=>value&&normalize(value).includes(query)))??[];
  function focusPending(){
    changeScope({filter:'pending'});
    reviewFilter.current?.focus({preventScroll:true});
    reviewFilter.current?.scrollIntoView({block:'nearest'});
  }
  return <main className="mx-auto w-full max-w-[1600px] space-y-6 pb-12">
    <header className="space-y-3">
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground"><Link href="/dashboard/finanzas" className="rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary">Finanzas</Link> / Control de proyectos</p>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0"><h1 className="font-heading text-[clamp(1.7rem,3vw,2.45rem)] font-light leading-tight tracking-tight">Conciliación por proyecto</h1><p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Compara las fuentes, identifica qué no cuadra y revisa el respaldo antes de registrar una observación.</p></div>
        <Link href="/dashboard/finanzas/cierre-mensual" className="inline-flex min-h-11 items-center gap-2 rounded-md bg-muted/60 px-3 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary">Cierre mensual <ArrowRight aria-hidden="true" className="size-4"/></Link>
      </div>
      <div className="flex items-start gap-2 rounded-md bg-muted/45 px-3 py-2.5 text-xs leading-5"><LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary"/><p><span className="font-semibold">Solo propuestas.</span> <span className="text-muted-foreground">Sin imputación definitiva ni cambios en el cierre oficial.</span></p></div>
    </header>

    <section aria-label="Filtros" className="space-y-3 rounded-xl bg-card p-3 sm:p-4">
      <nav className="grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1 sm:grid-cols-4" aria-label="Fuentes de conciliación">
        {sources.map(([key,name])=><button key={key} type="button" disabled={busy} aria-pressed={kind===key} onClick={()=>changeScope({source:key})} className={`min-h-11 rounded-md px-2 py-2 text-sm leading-tight outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${kind===key?'bg-card text-foreground font-semibold':'text-muted-foreground hover:bg-card/60 hover:text-foreground'}`}>{name}</button>)}
      </nav>
      <div className="flex items-center justify-between gap-2 pt-1"><p className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground"><SlidersHorizontal className="size-4" aria-hidden="true"/> Alcance de revisión</p>
        <div className="flex flex-wrap justify-end gap-1">
        {project||filter!=='all'?<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={()=>{changeScope({project:'',filter:'all'});reviewFilter.current?.focus()}} className="min-h-10">Limpiar filtros</Button>:null}
        <Button type="button" size="sm" variant="ghost" disabled={loading||busy} onClick={()=>{clearFolio();setReload(n=>n+1)}} className="min-h-10 gap-2"><RefreshCw aria-hidden="true" className="size-4"/>Actualizar</Button>
        </div>
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,.65fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
        <label className="min-w-0 text-xs font-medium">Período<input type="month" min="2019-01" max="2100-12" value={month} disabled={busy} className={field} onChange={e=>{if(/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value))changeScope({period:e.target.value})}}/></label>
        <label className="min-w-0 text-xs font-medium">Proyecto sugerido<select className={field} value={project} disabled={busy} onChange={e=>changeScope({project:e.target.value})}><option value="">Todos los registros</option>{project&&!data?.projects.some(p=>p.id===project)&&<option value={project}>Proyecto seleccionado</option>}{data?.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="min-w-0 text-xs font-medium">Estado de revisión<select ref={reviewFilter} className={field+' scroll-mt-20'} value={filter} disabled={busy} onChange={e=>changeScope({filter:e.target.value})}><option value="all">Todos</option><option value="pending">Pendientes y excepciones</option><option value="eligible">Coincidencias por revisar</option><option value="stale">Fuente modificada</option><option value="reviewed">Con observación</option></select></label>
      </div>
    </section>

    <div aria-live="polite" className="space-y-2">
      {loading&&<p role="status" className="rounded-lg bg-muted/40 px-4 py-5 text-sm text-muted-foreground">Evaluando registros del período…</p>}
      {message&&<p role="status" className="rounded-md bg-secondary/10 p-3 text-sm">{message}</p>}
      {error&&!selected&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 p-3 text-sm">{error}<Button variant="ghost" size="sm" onClick={()=>setReload(n=>n+1)} disabled={busy}>Reintentar</Button></div>}
    </div>

    {!loading&&data&&<>
        {canFindFolio?<div className="space-y-3 rounded-xl bg-card p-3 sm:p-4" aria-label="Localizar por folio">
          <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void findFolio()}}>
            <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium sm:max-w-56">Folio exacto
              <input type="search" maxLength={100} className="min-h-11 w-full rounded-md bg-muted/65 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary" value={folio} onChange={e=>{clearFolio();setFolio(e.target.value)}} />
            </label>
            <Button type="submit" variant="ghost" className="min-h-11 bg-muted/70" disabled={!folio.trim()||folioBusy||busy}><Search aria-hidden="true"/>Buscar folio</Button>
            {folioBusy?<Button type="button" variant="ghost" className="min-h-11" onClick={clearFolio}>Cancelar</Button>:null}
          </form>
          <p className="text-xs text-muted-foreground">Busca en el período y filtros activos, hasta {FOLIO_MAX_PAGES*RECONCILIATION_PAGE_SIZE} registros.</p>
          {folioBusy?<p role="status" className="text-sm">Buscando el mismo folio en otras páginas…</p>:null}
          {folioError?<p role="alert" className="text-sm">{folioError}</p>:null}
          {folioResult?<div className="space-y-2">
            <p role="status" className="text-xs font-medium">{folioResult.matches.length?'Coincidencias: '+count(folioResult.matches.length):folioResult.complete?'No hay coincidencias en el alcance consultado.':'No apareció en los registros revisados.'}{!folioResult.complete?' Búsqueda parcial: '+count(folioResult.examined)+' de '+count(folioResult.total)+'.':''}</p>
            {folioResult.matches.length?<ul className="space-y-1">{folioResult.matches.map(row=><li key={row.record_key+':'+row.line_key}>
              <button type="button" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-md bg-card px-3 py-2 text-left text-sm outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-primary" disabled={busy}
                onClick={e=>open(row,e.currentTarget)} aria-label={'Abrir folio encontrado '+(row.folio??'')+' '+(row.supplier??'')}>
                <span className="min-w-0 break-words"><strong className="font-semibold">Folio {row.folio}</strong><span className="ml-2 text-xs text-muted-foreground">{row.source_date}{row.supplier?' · '+row.supplier:''}</span></span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
              </button>
            </li>)}</ul>:null}
          </div>:null}
        </div>:null}
      <section aria-label="Resumen del diagnóstico" className="grid gap-1 overflow-hidden rounded-xl bg-muted/55 p-1 sm:grid-cols-3">
        {[['Registros evaluados',data.scope_total,'En el alcance seleccionado'],['Coincidencias de origen',consistent,'No implican una imputación'],['Pendientes de revisión',pending,'Incluye excepciones y cambios']].map(([name,n,hint],i)=><div key={name} className={`min-w-0 rounded-lg p-3 sm:p-4 ${i===2&&Number(n)>0?'bg-amber-100 text-amber-950 dark:bg-amber-400/15 dark:text-amber-200':'bg-card'}`}>
          <p className="text-xs font-medium">{name}</p><p className="mt-1 font-heading text-2xl font-medium tracking-tight tabular-nums sm:text-3xl">{count(Number(n))}</p><p className="mt-1 text-xs opacity-80">{hint}</p>
          {i===2&&Number(n)>0&&filter!=='pending'?<Button type="button" size="sm" variant="ghost" className="mt-2 h-10 gap-1.5 bg-amber-950/10 text-amber-950 hover:bg-amber-950/15 hover:text-amber-950 dark:bg-amber-100/10 dark:text-amber-100 dark:hover:bg-amber-100/15 dark:hover:text-amber-100" onClick={focusPending}>Ver pendientes <ChevronRight aria-hidden="true" className="size-3"/></Button>:null}
        </div>)}
      </section>

      <section className="space-y-3" aria-label="Bandeja de conciliación">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="font-heading text-lg font-medium tracking-tight">Registros de origen</h2><p className="mt-1 text-xs text-muted-foreground">{project?count(data.unscoped_total-data.scope_total)+' registros fuera de este filtro de propuestas. Selecciona todos para revisar las excepciones sin proyecto.':'Montos de origen, no costos confirmados.'}</p></div>
          <label className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md bg-muted/65 px-3 text-sm focus-within:ring-2 focus-within:ring-primary sm:w-64">
            <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground"/><span className="sr-only">Buscar en esta página</span><input type="search" value={pageQuery} onChange={e=>setPageQuery(e.target.value)} className="w-full min-w-0 bg-transparent outline-none placeholder:text-muted-foreground" placeholder="Filtrar página actual"/>
          </label>
        </div>
        <p aria-live="polite" className="text-xs tabular-nums text-muted-foreground">{data.total?offset+1:0}–{Math.min(offset+data.rows.length,data.total)} de {count(data.total)}{query?' · '+count(visibleRows.length)+' en la búsqueda de esta página':''}</p>
        <details className="rounded-md bg-muted/45 px-3 py-2.5">
          <summary className="cursor-pointer text-sm font-medium focus-visible:ring-2 focus-visible:ring-primary">Desglose del diagnóstico · {Object.keys(data.status_counts).length} estados</summary>
          <dl className="mt-3 grid gap-1 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(data.status_counts).sort((a,b)=>b[1]-a[1]).map(([key,n])=><div key={key} className="flex items-start justify-between gap-3 rounded-md bg-background/70 px-3 py-2 text-sm"><dt>{label(key)}</dt><dd className="tabular-nums">{count(n)}</dd></div>)}</dl>
        </details>
        {!data.rows.length?<div className={panel+' py-8'}><p className="text-sm font-medium">No hay registros para esta selección.</p><p className="mt-1 text-sm text-muted-foreground">El resultado no equivale a costo cero. Prueba otro período, fuente o proyecto.</p>{(project||filter!=='all')&&<Button size="sm" variant="ghost" className="mt-3" onClick={()=>{clearFolio();setProject('');setFilter('all');setOffset(0)}}>Limpiar filtros</Button>}</div>:
          visibleRows.length===0?<div className={panel+' py-6'}><p className="text-sm font-medium">No hay coincidencias en esta página.</p><p className="mt-1 text-xs text-muted-foreground">Puedes cambiar de página o limpiar la búsqueda; el período sigue intacto.</p><Button type="button" variant="ghost" size="sm" className="mt-2" onClick={()=>setPageQuery('')}>Limpiar búsqueda</Button></div>:
          <div className="rounded-lg bg-muted/45 p-1">
            <table className="w-full table-fixed text-left">
              <thead className="sr-only md:not-sr-only"><tr className="text-xs font-medium text-muted-foreground"><th scope="col" className="w-[28%] px-3 py-3">Documento / asiento</th><th scope="col" className="w-[18%] px-2 py-3">Monto de origen</th><th scope="col" className="w-[26%] px-2 py-3">Diagnóstico</th><th scope="col" className="w-[22%] px-2 py-3">Proyecto sugerido</th><th scope="col" className="w-[6%] py-3"><span className="sr-only">Acción</span></th></tr></thead>
              <tbody className="block space-y-1 md:table-row-group md:space-y-0">
                {visibleRows.map((row,i)=><tr key={row.record_key+':'+row.line_key} className={`grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-3 rounded-md p-3 md:table-row md:p-0 ${i%2===0?'bg-background/80':'bg-background/40'} hover:bg-background`}>
                  <td className="block min-w-0 align-top md:table-cell md:px-3 md:py-3.5"><p className="break-words text-sm font-medium">{row.folio||row.external_id}{row.line_key?' · '+row.line_key:''}</p><p className="mt-1 break-words text-xs leading-snug text-muted-foreground">{row.source_date} · {row.supplier||row.account_name||row.asset_code||'Origen'}</p></td>
                  <td className="block min-w-0 text-right align-top md:table-cell md:px-2 md:py-3.5 md:text-left"><span className="block text-[11px] text-muted-foreground md:hidden">Monto de origen</span><p className="break-all text-sm font-medium tabular-nums">{fmt(row.source_total,row.currency)}</p></td>
                  <td className="col-span-2 block min-w-0 align-top md:table-cell md:px-2 md:py-3.5"><SourceStatus row={row}/></td>
                  <td className="block min-w-0 align-top md:table-cell md:px-2 md:py-3.5"><span className="mb-1 block text-[11px] text-muted-foreground md:hidden">Proyecto sugerido</span><Proposal row={row}/></td>
                  <td className="block self-end text-right align-top md:table-cell md:px-1 md:py-2.5"><Button variant="ghost" size="icon" disabled={busy} aria-label={(data.can_edit?'Revisar ':'Ver detalle de ')+(row.folio||row.external_id)+(row.line_key?' partida '+row.line_key:'')} onClick={e=>open(row,e.currentTarget)} className="size-10 md:size-9"><ArrowRight aria-hidden="true" className="size-4"/></Button></td>
                </tr>)}
              </tbody>
            </table>
          </div>}
        <div className="flex items-center justify-end gap-2"><Button variant="ghost" disabled={offset===0||busy} onClick={()=>setOffset(n=>Math.max(0,n-50))}>Anterior</Button><Button variant="ghost" disabled={offset+50>=data.total||busy} onClick={()=>setOffset(n=>n+50)}>Siguiente <ArrowRight aria-hidden="true" className="size-4"/></Button></div>
      </section>

      <Sheet open={selected!==null} onOpenChange={open=>{if(!open&&!busy)setSelected(null)}}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl border-0 motion-reduce:animate-none" onCloseAutoFocus={e=>{e.preventDefault();lastTrigger.current?.focus()}} onEscapeKeyDown={e=>{if(busy)e.preventDefault()}} onInteractOutside={e=>{if(busy)e.preventDefault()}}>
          {selected&&<>
            <SheetHeader className="px-5 pb-0 pt-6 pr-12 sm:px-6">
              <p className="text-[11px] font-medium uppercase tracking-[0.13em] text-muted-foreground">Conciliación · {sources.find(([key])=>key===kind)?.[1]}</p>
              <SheetTitle className="font-heading text-xl font-medium leading-snug">Revisión de origen · {selected.folio||selected.external_id}</SheetTitle>
              <SheetDescription>{selected.source_date}{selected.line_key?' · partida '+selected.line_key:''}</SheetDescription>
            </SheetHeader>
            <div className="min-w-0 space-y-5 px-5 pb-8 sm:px-6">
              <div className={panel+' space-y-3'}>
                <SourceStatus row={selected}/>
                <div><p className="text-xs text-muted-foreground">Monto de origen</p><p className="mt-1 text-2xl font-medium tabular-nums break-all">{fmt(selected.source_total,selected.currency)}</p></div>
                <div><p className="mb-1 text-xs text-muted-foreground">Proyecto sugerido</p><Proposal row={selected} links/></div>
              </div>
              <AmountComparison row={selected}/>
              {selected.trace_status?<div className="rounded-md bg-muted/70 p-4"><p className="text-xs font-medium text-muted-foreground">Traza nativa</p><p className="mt-1 text-sm font-medium">{label(selected.trace_status)}</p>{selected.covered_items!=null?<p className="mt-1 text-xs text-muted-foreground">Ítems cubiertos: {selected.covered_items} de {selected.line_count??'sin total verificado'}</p>:null}</div>:null}
              {data.can_edit? <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save()}}>
                <h3 className="font-heading text-base font-medium">Observación de Finanzas</h3>
                <label className="block text-sm font-medium">Acción<select className={field} value={decision} disabled={busy} onChange={e=>setDecision(e.target.value)}><option value="observed">Registrar observación</option><option value="returned">Marcar excepción por resolver</option></select></label>
                <label className="block text-sm font-medium">Observación o corrección requerida<textarea className={field+' resize-y'} maxLength={500} required value={reference} disabled={busy} onChange={e=>setReference(e.target.value)} rows={3}/></label>
                <label className="block text-sm font-medium">Respaldo <span className="text-muted-foreground font-normal">(opcional)</span><select className={field} value={document} disabled={busy} onChange={e=>setDocument(e.target.value)}><option value="">Sin documento</option>{data.documents.map(d=><option key={d.id} value={d.id}>{d.original_name}</option>)}</select></label>
                {error&&<p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm">{error}</p>}
                <Button type="submit" disabled={busy||!reference.trim()} className="w-full">{busy?'Guardando…':'Registrar revisión'}</Button>
                <p className="text-xs text-muted-foreground">Registra evidencia, sin autorizar imputaciones ni modificar las fuentes.</p>
              </form>:<p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">Solo lectura · no tienes permiso de registrar revisiones.</p>}
              <details className="space-y-3 rounded-md bg-muted/45 p-4" open><summary className="cursor-pointer text-sm font-medium">Trazabilidad y respaldo</summary><div className="mt-3"><Details row={selected} kind={kind} caseHref={financeLaudusCaseHref(kind,selected.external_id,reconciliationScopeSearch('',{period:month,source:kind,project,filter}))}/></div></details>
            </div>
          </>}
        </SheetContent>
      </Sheet>
    </>}
  </main>
}
