'use client';

import {useEffect,useState} from 'react';
import Link from 'next/link';
import {Button} from '@/components/ui/button';

type Area='finance'|'engineering'|'legal';
type Status='draft'|'review'|'returned'|'preliminary'|'closed';
type Doc={id:string;original_name:string;sha256:string};
type Project={id:string;name:string;status:string;close_status:Status|null;close_id:string|null;revision:number|null};
type Finance={actual_month_clp:string;actual_ytd_clp:string;open_commitments_clp:string;accounting_document_id:string;accounting_document_name:string;accounting_sha256:string;accounting_reference:string;commitment_document_id:string;commitment_document_name:string;commitment_sha256:string;commitment_reference:string;bridge_reference:string|null;cutoff:string};
type Progress={physical_progress_pct:number;observed_on:string;source_reference:string;source_document_id:string;source_document_name:string|null;source_sha256:string};
type Detail={project:{id:string;name:string;status:string;target_date:string|null};budget:{id:string;version:number;approval_authority:string;approval_decision_date:string;approval_reference:string;source_file_name:string;source_document_id:string;approval_document_id:string}|null;annual_allocated_clp:string|null;allocations:{line_id:string;cost_center_code:string;name:string;amount_clp:string;source_reference:string;other_projects:number}[];finance:Finance|null;prior_ytd_clp:string|null;ytd_bridge_gap_clp:string|null;annual_less_actual_ytd_clp:string|null;annual_less_ytd_and_open_clp:string|null;progress:Progress|null;contracts:{contract_id:string;reference:string}[];center_evidence:{cost_center_code:string;event_type:string;records:number;amount_clp:string|null;first_event:string;last_event:string}[]};
type Close={id:string;revision:number;status:Status;edit_token:string;snapshot_digest:string|null;submitted_at:string|null;preliminary_at:string|null;base_close_id:string|null};
type Review={id:string;area:Area;decision:'accepted'|'returned';evidence_reference:string;source_document_id:string|null;source_sha256:string|null;reviewed_at:string;reviewer_id:string};
type Event={id:string;event_type:string;created_at:string;actor_id:string;event_data:Record<string,unknown>};
type Workspace={area:Area;can_edit:boolean;period:string;official_close_enabled:false;selected:Close|null;detail:Detail|null;live_digest:string|null;projects:Project[];versions:{id:string;revision:number;status:Status}[];documents:Doc[];reviews:Review[];events:Event[];month_ended:boolean};

const areas:Area[]=['engineering','legal','finance'];
const areaLabel:Record<Area,string>={engineering:'Ingeniería',legal:'Legal',finance:'Finanzas'};
const statusLabel:Record<Status,string>={draft:'Borrador',review:'En revisión',returned:'Devuelto',preliminary:'Preliminar conforme',closed:'Histórico cerrado'};
const eventLabel:Record<string,string>={draft_created:'Borrador creado',finance_saved:'Datos financieros respaldados',progress_saved:'Avance físico registrado',submitted:'Enviado a revisión',review_recorded:'Revisión registrada',preliminary_ready:'Cierre preliminar conforme'};
const field='w-full rounded-md bg-background px-3 py-2.5 text-sm ring-1 ring-border focus:ring-2 focus:ring-primary disabled:opacity-50';
const panel='space-y-4 rounded-xl bg-muted/45 p-4 sm:p-6';
const blankFinance={actual_month_clp:'',actual_ytd_clp:'',open_commitments_clp:'',accounting_document_id:'',accounting_reference:'',commitment_document_id:'',commitment_reference:'',bridge_reference:''};
const blankProgress={progress_pct:'',observed_on:'',document_id:'',reference:''};
const dateTime=(value:string)=>new Date(value).toLocaleString('es-CL',{timeZone:'America/Santiago'});
function money(value:string|null|undefined){
  if(value==null)return 'Sin respaldo';
  const match=/^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if(!match)return 'No verificable';
  const fraction=(match[3]??'').replace(/0+$/,'');
  return (match[1]?'−':'')+'$ '+BigInt(match[2]).toLocaleString('es-CL')+(fraction?','+fraction:'');
}
function monthEnd(month:string){
  if(!/^\d{4}-\d{2}$/.test(month))return '';
  const [year,m]=month.split('-').map(Number);
  return new Date(Date.UTC(year,m,0)).toISOString().slice(0,10);
}
function DocumentSelect({value,onChange,docs,label,required=true}:{value:string;onChange:(v:string)=>void;docs:Doc[];label:string;required?:boolean}){
  return <label className="block text-sm">{label}<select required={required} className={field} value={value} onChange={e=>onChange(e.target.value)}><option value="">{required?'Seleccionar respaldo':'Sin documento (observación)'}</option>{docs.map(d=><option key={d.id} value={d.id}>{d.original_name}</option>)}</select></label>;
}

export function MonthlyCloseWorkspace(){
  const [month,setMonth]=useState('2027-01'),[project,setProject]=useState(''),[revision,setRevision]=useState('');
  const [data,setData]=useState<Workspace|null>(null),[loading,setLoading]=useState(true),[reload,setReload]=useState(0),[busy,setBusy]=useState(false);
  const [error,setError]=useState(''),[message,setMessage]=useState('');
  const [fin,setFin]=useState(blankFinance),[noOverlap,setNoOverlap]=useState(false);
  const [prog,setProg]=useState(blankProgress);
  const [reviewDecision,setReviewDecision]=useState<'accepted'|'returned'>('accepted'),[reviewReference,setReviewReference]=useState(''),[reviewDoc,setReviewDoc]=useState(''),[submitConfirmed,setSubmitConfirmed]=useState(false);
  const period=month+'-01';
  const selected=data?.selected,detail=data?.detail;
  const latest=!selected||data?.versions[0]?.id===selected.id;
  const writable=data?.can_edit===true&&latest&&!loading;
  const isDraft=selected?.status==='draft';
  useEffect(()=>{
    const controller=new AbortController();let active=true;
    setLoading(true);setError('');setData(null);setSubmitConfirmed(false);setReviewDoc('');setReviewReference('');setReviewDecision('accepted');
    const params=new URLSearchParams({period});if(project)params.set('project',project);if(revision)params.set('close',revision);
    fetch('/api/project-control/monthly-close?'+params,{cache:'no-store',credentials:'include',signal:controller.signal})
      .then(async r=>{const result=await r.json();if(!r.ok)throw new Error(result.error||'No se pudo cargar el cierre.');
        if(!Array.isArray(result.projects)||!Array.isArray(result.versions)||!Array.isArray(result.documents)||result.official_close_enabled!==false)throw new Error('Respuesta de cierre no válida.');
        if(active){setData(result);setLoading(false);const f=result.detail?.finance,p=result.detail?.progress;
          setFin(f?{actual_month_clp:f.actual_month_clp,actual_ytd_clp:f.actual_ytd_clp,open_commitments_clp:f.open_commitments_clp,accounting_document_id:f.accounting_document_id,accounting_reference:f.accounting_reference,commitment_document_id:f.commitment_document_id,commitment_reference:f.commitment_reference,bridge_reference:f.bridge_reference??''}:blankFinance);
          setNoOverlap(false);
          setProg(p?{progress_pct:String(p.physical_progress_pct),observed_on:p.observed_on,document_id:p.source_document_id,reference:p.source_reference}:blankProgress);
        }
      }).catch(e=>{if(active){setError(e instanceof Error?e.message:'No se pudo cargar el cierre.');setLoading(false);}});
    return()=>{active=false;controller.abort();};
  },[period,project,revision,reload]);
  async function mutate(action:string,body:Record<string,unknown>={}){
    if(busy||!project)return;
    setBusy(true);setError('');setMessage('');
    try{
      const response=await fetch('/api/project-control/monthly-close',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',
        body:JSON.stringify({action,period,project_id:project,close_id:selected?.id,edit_token:selected?.edit_token,...body})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||'No se registró la operación.');
      setMessage(action==='start'?'Borrador creado.':action==='submit'?'Fotografía enviada a las tres áreas; cierre oficial bloqueado.':action==='review'?'Revisión registrada.':'Respaldo registrado.');
      if(action==='start')setRevision(result.close_id);
      setReload(i=>i+1);
    }catch(e){setError(e instanceof Error?e.message:'No se registró la operación.');}
    finally{setBusy(false);}
  }
  const docs=data?.documents??[];
  const numPreliminary=data?.projects.filter(p=>p.close_status==='preliminary').length??0;
  const numReview=data?.projects.filter(p=>p.close_status==='review').length??0;
  const numPending=data?.projects.filter(p=>p.close_status!=='preliminary').length??0;
  const allInputs=Boolean(detail?.budget&&detail.annual_allocated_clp!==null&&detail.finance&&detail.progress);
  const bridgeNeeded=detail?.ytd_bridge_gap_clp!=null&&BigInt(detail.ytd_bridge_gap_clp)!==BigInt(0);
  const myReview=data?.reviews.find(r=>r.area===data.area);
  const home=data?.area==='engineering'?'/dashboard/ingenieria/proyectos':data?.area==='legal'?'/dashboard/legal':'/dashboard/finanzas';
  const portfolioName=data?.area?areaLabel[data.area]:'Proyectos';
  return <main className="mx-auto w-full max-w-[1600px] space-y-6 pb-12">
    <header className="space-y-2">
      <Link className="text-sm text-muted-foreground hover:text-foreground" href={home}>{portfolioName}</Link>
      <h1 className="text-2xl font-medium tracking-tight sm:text-3xl">Cierre mensual por proyecto</h1>
      <p className="text-sm text-muted-foreground">Presupuesto autorizado, costos conciliados, compromisos abiertos y avance físico al corte.</p>
    </header>
    <div className="rounded-lg bg-muted p-4 text-sm">
      <p className="font-medium">Cierre oficial bloqueado</p>
      <p className="mt-1 text-muted-foreground">Las conformidades de las tres áreas generan un cierre preliminar. La autoridad del cierre definitivo aún no está definida.</p>
    </div>
    <div className="grid items-end gap-3 sm:grid-cols-[180px_1fr_180px_auto]">
      <label className="text-sm">Período<input type="month" min="2027-01" max="2100-12" className={field} value={month} disabled={busy} onChange={e=>{if(e.target.value&&e.target.value>='2027-01'&&e.target.value<='2100-12'){setMonth(e.target.value);setRevision('');setMessage('');}}}/></label>
      <label className="text-sm">Proyecto<select className={field} value={project} disabled={busy||loading} onChange={e=>{setProject(e.target.value);setRevision('');setMessage('');}}><option value="">Seleccionar proyecto</option>{data?.projects.map(p=><option key={p.id} value={p.id}>{p.name} · {p.close_status?statusLabel[p.close_status]:'Sin cierre'}</option>)}</select></label>
      <label className="text-sm">Revisión<select className={field} disabled={busy||loading||!data?.versions.length} value={selected?.id??''} onChange={e=>{setRevision(e.target.value);setMessage('');}}>{!data?.versions.length&&<option value="">Sin revisión</option>}{data?.versions.map(v=><option key={v.id} value={v.id}>R{v.revision} · {statusLabel[v.status]}</option>)}</select></label>
      <Button variant="outline" disabled={busy||loading} onClick={()=>setReload(i=>i+1)}>Actualizar</Button>
    </div>
    {error&&<p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    {message&&<p role="status" className="rounded-md bg-muted p-3 text-sm">{message}</p>}
    {loading&&<p role="status" className="text-sm text-muted-foreground">Consultando cartera y fuentes…</p>}
    {data&&<>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Proyectos registrados',data.projects.length],['Preliminares',numPreliminary],['En revisión',numReview],['Sin conformidad preliminar',numPending]].map(([label,value])=><div key={label} className="rounded-lg bg-muted/60 p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-medium tabular-nums">{value}</p></div>)}</div>
      {!project&&<section className={panel}><h2 className="font-medium">Cartera del período</h2>{data.projects.length? <div className="grid gap-2 sm:grid-cols-2">{data.projects.map(p=><button type="button" key={p.id} className="flex items-start justify-between gap-2 rounded-md bg-background/70 p-3 text-left hover:bg-background" onClick={()=>{setProject(p.id);setRevision('');setMessage('');}}><span className="min-w-0 break-words text-sm font-medium">{p.name}<span className="block text-xs font-normal text-muted-foreground">Estado del proyecto: {p.status}</span></span><span className="shrink-0 text-xs text-muted-foreground">{p.close_status?statusLabel[p.close_status]:'Sin cierre'}</span></button>)}</div>:<p className="text-sm text-muted-foreground">No hay proyectos registrados.</p>}</section>}
      {project&&detail&&<>
        <section className={panel}>
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-medium">{detail.project.name}</h2><p className="text-xs text-muted-foreground">Corte {monthEnd(month)} · {selected?'R'+selected.revision+' · '+statusLabel[selected.status]:'Sin borrador'} · {areaLabel[data.area]}</p></div>
          {writable&&data.area==='finance'&&(!selected||['returned','preliminary'].includes(selected.status))&&<Button disabled={busy} onClick={()=>void mutate('start',{request_id:crypto.randomUUID(),base_close_id:selected?.id??null})}>{selected?'Crear nueva revisión':'Crear borrador'}</Button>}</div>
          {!latest&&<p className="text-sm text-muted-foreground">Revisión histórica de solo lectura. Las cifras no se recalculan.</p>}
          {!selected&&<p className="text-sm text-muted-foreground">Finanzas debe abrir un borrador para registrar los respaldos. Las cifras sin fuente no se muestran como cero.</p>}
          {selected?.status==='draft'&&!data.month_ended&&<p className="text-sm text-muted-foreground">El mes aún no termina. Se puede preparar el borrador y registrar observaciones de avance durante el período; los saldos de corte y el envío a revisión se habilitan al finalizarlo.</p>}
          {detail.budget?<p className="text-xs text-muted-foreground">Presupuesto V{detail.budget.version} · {detail.budget.approval_authority==='gerencia'?'Gerencia':'Directorio'} · {detail.budget.approval_decision_date} · {detail.budget.approval_reference} · {detail.budget.source_file_name}</p>:<p className="rounded-md bg-background p-3 text-sm">Pendiente: presupuesto externo autorizado y respaldado para este ejercicio y corte.</p>}
          {detail.budget&&detail.annual_allocated_clp===null&&<p className="rounded-md bg-background p-3 text-sm">El proyecto no tiene asignación registrada en la versión autorizada.</p>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              ['Presupuesto anual asignado',money(detail.annual_allocated_clp)],
              ['Costos reales del mes · conciliados',money(detail.finance?.actual_month_clp)],
              ['Costos reales acumulados · conciliados',money(detail.finance?.actual_ytd_clp)],
              ['Compromisos abiertos al corte',money(detail.finance?.open_commitments_clp)],
              ['Diferencia anual − costo acumulado',money(detail.annual_less_actual_ytd_clp)],
              ['Margen teórico tras compromisos',money(detail.annual_less_ytd_and_open_clp)],
            ].map(([label,value])=><div key={label} className="rounded-md bg-background/80 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-words text-lg font-medium tabular-nums">{value}</p></div>)}
          </div>
          <p className="text-xs text-muted-foreground">Comparación contra la asignación anual, no una curva mensual. El margen teórico no es saldo contable ni disponibilidad de caja. Datos documentales conciliados, sin conexión oficial de devengo ni compromisos abiertos.</p>
          {detail.prior_ytd_clp!==null&&<p className="text-sm">Acumulado preliminar anterior: {money(detail.prior_ytd_clp)} · Diferencia de conciliación: {money(detail.ytd_bridge_gap_clp)}{bridgeNeeded?' (requiere explicación y respaldo)':''}</p>}
          {detail.finance&&<details className="rounded-md bg-background/70 p-3 text-sm"><summary className="cursor-pointer font-medium">Fuentes de la conciliación</summary><p className="mt-2 break-words">Contabilidad: {detail.finance.accounting_document_name} · {detail.finance.accounting_reference}</p><p className="break-words">Compras: {detail.finance.commitment_document_name} · {detail.finance.commitment_reference}</p>{detail.finance.bridge_reference&&<p className="break-words">Puente acumulado: {detail.finance.bridge_reference}</p>}<p className="mt-1 text-xs text-muted-foreground">Documentos verificados en el registro; fecha de corte {detail.finance.cutoff}.</p><p className="break-all text-xs text-muted-foreground">Contabilidad: {detail.finance.accounting_document_id} · SHA-256 {detail.finance.accounting_sha256}</p><p className="break-all text-xs text-muted-foreground">Compras: {detail.finance.commitment_document_id} · SHA-256 {detail.finance.commitment_sha256}</p></details>}
        </section>
        <section className={panel}>
          <h2 className="font-medium">Avance físico y contratos</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-md bg-background/80 p-4"><p className="text-xs text-muted-foreground">Avance físico respaldado</p><p className="mt-1 text-xl font-medium">{detail.progress?detail.progress.physical_progress_pct+' %':'Sin observación'}</p>{detail.progress&&<><div className="mt-3 h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{width:detail.progress.physical_progress_pct+'%'}}/></div><p className="mt-2 break-words text-xs text-muted-foreground">{detail.progress.observed_on} · {detail.progress.source_document_name??'Documento registrado'} · {detail.progress.source_reference}</p></>}</div>
            <div className="rounded-md bg-background/80 p-4"><p className="text-xs text-muted-foreground">Vínculos contractuales existentes</p><p className="mt-1 text-xl font-medium">{detail.contracts.length}</p><p className="mt-2 text-xs text-muted-foreground">Legal confirma el alcance contractual. Ausencia de vínculos no acredita ausencia de contratos.</p>{detail.contracts.length>0&&<details className="mt-2 text-sm"><summary className="cursor-pointer">Referencias contractuales</summary><ul className="mt-2 space-y-1">{detail.contracts.map(c=><li key={c.contract_id} className="break-words text-xs">{c.reference} · {c.contract_id}</li>)}</ul></details>}</div>
          </div>
        </section>
        <section className={panel}>
          <h2 className="font-medium">Evidencia canónica por centro de costo</h2>
          {data.area==='finance'&&<Link href={'/dashboard/finanzas/conciliacion-proyectos?period='+encodeURIComponent(month)+'&project='+encodeURIComponent(project)} className="text-sm font-medium underline underline-offset-4">Revisar conciliación de costos, facturas y órdenes (solo propuestas)</Link>}
          <p className="text-sm text-muted-foreground">Las asignaciones vinculan presupuesto, no prueban la imputación de cada gasto. Estos importes se muestran como evidencia del centro, nunca se suman automáticamente al costo del proyecto.</p>
          {detail.allocations.length?<div className="overflow-x-auto"><table className="w-full min-w-[740px] text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">Centro / asignación</th><th className="p-2 text-right">Presupuesto asignado</th><th className="p-2 text-right">Costos de activos del mes</th><th className="p-2 text-right">OC del mes (importe histórico)</th></tr></thead><tbody>{detail.allocations.map(a=><tr key={a.line_id} className="border-t border-border/50"><td className="p-2"><p className="font-medium">{a.cost_center_code} · {a.name}</p><p className="text-xs text-muted-foreground">{a.other_projects>0?'Centro compartido con '+a.other_projects+' proyecto(s)':'Sin otra asignación positiva registrada'} · {a.source_reference}</p></td><td className="p-2 text-right">{money(a.amount_clp)}</td>{['actual_cost','purchase_commitment'].map(type=>{const e=detail.center_evidence.find(x=>x.cost_center_code===a.cost_center_code&&x.event_type===type);return <td className="p-2 text-right" key={type}>{money(e?.amount_clp)}{e&&<p className="text-xs text-muted-foreground">{e.records} registros · {new Date(e.last_event).toLocaleDateString('es-CL',{timeZone:'America/Santiago'})}</p>}</td>;})}</tr>)}</tbody></table></div>:<p className="text-sm text-muted-foreground">Sin partidas asignadas para consultar evidencia por centro.</p>}
        </section>
        {writable&&isDraft&&data.area==='finance'&&<section className={panel}>
          <h2 className="font-medium">Registrar conciliación financiera al corte</h2>
          <p className="text-sm text-muted-foreground">Registra importes de un documento conciliado por proyecto y período. Usa cero solo si el respaldo lo acredita; los importes negativos representan ajustes o créditos.</p>
          {!docs.length&&<p className="rounded-md bg-background p-3 text-sm">No hay documentos elegibles: recepción documental debe clasificar los respaldos en Finanzas.</p>}
          <form onSubmit={e=>{e.preventDefault();void mutate('finance',{...fin,no_overlap_confirmed:noOverlap});}}>
            <fieldset disabled={busy||!data.month_ended} className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Costo real del mes (CLP)<input required className={field} inputMode="numeric" pattern="-?[0-9]{1,15}" value={fin.actual_month_clp} onChange={e=>{setFin({...fin,actual_month_clp:e.target.value});setNoOverlap(false);}}/></label>
              <label className="text-sm">Costo real acumulado del año (CLP)<input required className={field} inputMode="numeric" pattern="-?[0-9]{1,15}" value={fin.actual_ytd_clp} onChange={e=>{setFin({...fin,actual_ytd_clp:e.target.value});setNoOverlap(false);}}/></label>
              <DocumentSelect docs={docs} label="Respaldo contable" value={fin.accounting_document_id} onChange={v=>{setFin({...fin,accounting_document_id:v});setNoOverlap(false);}}/>
              <label className="text-sm">Referencia contable (proyecto, período y filas/página)<input required maxLength={500} className={field} value={fin.accounting_reference} onChange={e=>{setFin({...fin,accounting_reference:e.target.value});setNoOverlap(false);}}/></label>
              <label className="text-sm">Compromisos de compra abiertos (CLP)<input required inputMode="numeric" pattern="[0-9]{1,15}" className={field} value={fin.open_commitments_clp} onChange={e=>{setFin({...fin,open_commitments_clp:e.target.value});setNoOverlap(false);}}/></label>
              <DocumentSelect docs={docs} label="Respaldo de compromisos al corte" value={fin.commitment_document_id} onChange={v=>{setFin({...fin,commitment_document_id:v});setNoOverlap(false);}}/>
              <label className="text-sm">Referencia de compromisos (OC, saldo o reporte)<input required maxLength={500} className={field} value={fin.commitment_reference} onChange={e=>{setFin({...fin,commitment_reference:e.target.value});setNoOverlap(false);}}/></label>
              <label className="text-sm">Explicación de ajustes al acumulado (si aplica)<input maxLength={500} className={field} value={fin.bridge_reference} onChange={e=>setFin({...fin,bridge_reference:e.target.value})}/></label>
              <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={noOverlap} onChange={e=>setNoOverlap(e.target.checked)}/>Confirmo que los importes corresponden a este proyecto y al corte, y que los compromisos abiertos excluyen importes ya contabilizados.</label>
              <Button type="submit" disabled={!noOverlap||!docs.length}>Guardar datos conciliados</Button>
            </fieldset>
          </form>
        </section>}
        {writable&&isDraft&&data.area==='engineering'&&<section className={panel}>
          <h2 className="font-medium">Registrar avance de Ingeniería</h2>
          {!docs.length&&<p className="rounded-md bg-background p-3 text-sm">No hay respaldo clasificado en el área Ingeniería (ingenieria).</p>}
          <form onSubmit={e=>{e.preventDefault();void mutate('progress',prog);}}><fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Avance físico (%)<input required inputMode="decimal" pattern="[0-9]{1,3}(\.[0-9]{1,2})?" className={field} value={prog.progress_pct} onChange={e=>setProg({...prog,progress_pct:e.target.value})}/></label>
            <label className="text-sm">Fecha de observación<input type="date" required min={period} max={monthEnd(month)} className={field} value={prog.observed_on} onChange={e=>setProg({...prog,observed_on:e.target.value})}/></label>
            <DocumentSelect docs={docs} label="Respaldo de medición" value={prog.document_id} onChange={v=>setProg({...prog,document_id:v})}/>
            <label className="text-sm">Referencia de medición / informe<input required maxLength={500} className={field} value={prog.reference} onChange={e=>setProg({...prog,reference:e.target.value})}/></label>
            <Button type="submit" disabled={!docs.length}>Guardar avance respaldado</Button>
          </fieldset></form>
        </section>}
        {writable&&isDraft&&data.area==='finance'&&<section className={panel}>
          <h2 className="font-medium">Enviar a revisión</h2>
          <ul className="space-y-1 text-sm text-muted-foreground">
            <li>{data.month_ended?'✓':'Pendiente ·'} Mes terminado</li>
            <li>{detail.budget&&detail.annual_allocated_clp!==null?'✓':'Pendiente ·'} Presupuesto autorizado y asignación al proyecto</li>
            <li>{detail.finance?'✓':'Pendiente ·'} Costos y compromisos conciliados</li>
            <li>{detail.progress?'✓':'Pendiente ·'} Avance físico respaldado</li>
            {bridgeNeeded&&<li>{detail.finance?.bridge_reference?'✓':'Pendiente ·'} Explicación del puente acumulado</li>}
          </ul>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={submitConfirmed} disabled={busy||!allInputs||!data.month_ended} onChange={e=>setSubmitConfirmed(e.target.checked)}/>Confirmo que se congelará esta evidencia para revisión de las tres áreas, sin cierre oficial.</label>
          <Button disabled={busy||!submitConfirmed||!allInputs||!data.month_ended||!data.live_digest||(bridgeNeeded&&!detail.finance?.bridge_reference)} onClick={()=>void mutate('submit',{expected_digest:data.live_digest})}>Enviar a revisión</Button>
        </section>}
        {selected&&<section className={panel}>
          <h2 className="font-medium">Conformidad por área</h2>
          <div className="grid gap-3 sm:grid-cols-3">{areas.map(area=>{const review=data.reviews.find(r=>r.area===area);return <div key={area} className="rounded-md bg-background/80 p-3"><p className="text-sm font-medium">{areaLabel[area]}</p><p className="mt-1 text-sm text-muted-foreground">{review?review.decision==='accepted'?'Conforme':'Devuelto':'Pendiente'}</p>{review&&<><p className="mt-2 break-words text-xs">{review.evidence_reference}</p><p className="text-xs text-muted-foreground">{dateTime(review.reviewed_at)}</p></>}</div>;})}</div>
          {selected.status==='preliminary'&&<p className="rounded-md bg-background p-3 text-sm">Conformidad documentada de las tres áreas. Cierre preliminar, no cierre contable definitivo.</p>}
          {selected.status==='returned'&&<p className="rounded-md bg-background p-3 text-sm">Revisión devuelta e inmutable. Finanzas puede abrir una nueva revisión; los respaldos deben registrarse nuevamente.</p>}
          {selected.status==='review'&&writable&&!myReview&&<form onSubmit={e=>{e.preventDefault();void mutate('review',{decision:reviewDecision,reference:reviewReference,document_id:reviewDoc||null,snapshot_digest:selected.snapshot_digest});}}>
            <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Decisión de {areaLabel[data.area]}<select className={field} value={reviewDecision} onChange={e=>setReviewDecision(e.target.value as 'accepted'|'returned')}><option value="accepted">Conforme con esta fotografía</option><option value="returned">Devolver para corrección</option></select></label>
              <DocumentSelect docs={docs} label="Documento de revisión" value={reviewDoc} required={reviewDecision==='accepted'} onChange={setReviewDoc}/>
              <label className="text-sm sm:col-span-2">Referencia / observación<input required maxLength={500} className={field} value={reviewReference} onChange={e=>setReviewReference(e.target.value)}/></label>
              <p className="text-xs text-muted-foreground sm:col-span-2">{data.area==='legal'?'Confirma el alcance contractual o respalda expresamente su ausencia.':data.area==='engineering'?'Confirma la medición física y su evidencia.':'Confirma los datos conciliados, el presupuesto y la separación entre costos y compromisos.'}</p>
              <Button type="submit" disabled={reviewDecision==='accepted'&&!reviewDoc}>{reviewDecision==='accepted'?'Registrar conformidad':'Devolver revisión'}</Button>
            </fieldset>
          </form>}
        </section>}
        {selected&&<section className={panel}><h2 className="font-medium">Historial y revisiones</h2>{selected.snapshot_digest&&<p className="break-all text-xs text-muted-foreground">Identificador de fotografía: {selected.snapshot_digest}</p>}{data.events.length?<ul className="space-y-2 text-sm">{data.events.map(e=><li key={e.id} className="rounded-md bg-background/70 p-3"><p>{eventLabel[e.event_type]??e.event_type}</p><p className="break-all text-xs text-muted-foreground">{dateTime(e.created_at)} · Usuario {e.actor_id}</p></li>)}</ul>:<p className="text-sm text-muted-foreground">Sin eventos registrados.</p>}</section>}
      </>}
    </>}
  </main>;
}
