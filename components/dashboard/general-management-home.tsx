'use client';

import Link from 'next/link';
import {useState} from 'react';
import useSWR from 'swr';
import {ArrowRight,RefreshCw,UserRound} from 'lucide-react';
import {useModuleAccess} from '@/hooks/use-module-access';
import {Button} from '@/components/ui/button';
import {StatePanel} from '@/components/ui/state-panel';
import {MinasPlantaBoard} from './minas-planta-board';
import {ManagementModuleSummary} from './management-module-summary';
import {GerenciaProjectEvidenceCoverage} from './gerencia-project-evidence-coverage';
import {ExecutiveFocus} from './executive-focus';
import {MANAGEMENT_PROFILE_HREF} from '@/lib/dashboard/management-profile.mjs';
import {buildGeneralManagementAgenda,generalManagementAreaLinks,generalManagementMode,type GeneralManagementCard,type GeneralManagementCommitments,type GeneralManagementInbox} from '@/lib/dashboard/general-management.mjs';

const chileClock=new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'});
const dateOnly=new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const chileDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'});
const labels={own:'A mi cargo',escalation:'Escalación al cargo',commitment:'Compromiso asignado'};
const severity={critical:'Crítica',warning:'Atención',info:'Seguimiento'};
const styles={critical:'bg-destructive/10 text-destructive',warning:'bg-muted text-foreground',info:'bg-muted/70 text-muted-foreground'};
const fetcher=async ([url]:[string,string,string])=>{
  const result=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!result.ok)throw new Error('No se pudo verificar la fuente.');
  return result.json();
};

function DecisionCard({row}:{row:GeneralManagementCard}) {
  const closed=row.status==='done';
  const deadline=row.dueDate?dateOnly.format(new Date(row.dueDate+'T12:00:00Z')):row.dueAt?chileClock.format(new Date(row.dueAt)):null;
  return <li className="min-w-0 rounded-md bg-card p-4">
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className={'rounded px-2 py-1 font-medium '+styles[row.severity]}>{closed?'Cerrado':severity[row.severity]}</span>
      <span className="text-muted-foreground">{labels[row.kind]} · {row.source}</span>
      {row.blocked&&<span className="font-medium">Bloqueado</span>}
      {row.status==='in_progress'&&<span>En curso</span>}
    </div>
    <p className="mt-2 break-words font-medium">{row.title}</p>
    <p className="mt-1 break-words text-sm text-muted-foreground">{row.detail}</p>
    <p className="mt-2 break-words text-xs"><span className="text-muted-foreground">Responsable: </span>{row.followUp?.responsible??row.responsible??'Sin responsable individual verificable'}</p>
    {row.followUp&&<div className="mt-1 text-xs">
      <p>{row.followUp.dueDate?(row.followUp.overdue?'Compromiso vencido · ':'Plazo del compromiso · ')+dateOnly.format(new Date(row.followUp.dueDate+'T12:00:00Z')):'Compromiso sin plazo registrado'} · {row.followUp.status==='blocked'?'Bloqueado':row.followUp.status==='in_progress'?'En curso':'Abierto'}</p>
      {row.followUp.note&&<p className="mt-1 break-words text-muted-foreground">Último registro: {row.followUp.note}</p>}
      <Link href={row.followUp.href} className="inline-flex min-h-9 items-center font-medium underline">Abrir compromiso vinculado</Link>
    </div>}
    {row.kind==='commitment'&&<details className="mt-2 text-xs">
      <summary className="min-h-9 cursor-pointer font-medium">Registro y respaldo</summary>
      <p className="break-words text-muted-foreground">Origen: {row.evidence??'Sin referencia registrada'}</p>
      <p className="mt-1 break-words">{row.closureNote?(closed?'Nota de cierre: ':'Último registro: ')+row.closureNote:closed?'Cierre sin nota registrada':'Sin registro de resolución'}</p>
      {closed&&<p className="mt-1 text-muted-foreground">{row.closedAt?'Última actualización: '+chileClock.format(new Date(row.closedAt))+' · ':''}El estado cerrado no certifica por sí solo la evidencia de cumplimiento.</p>}
    </details>}
    {row.kind!=='commitment'&&row.evidence&&row.evidence!==row.detail&&<details className="mt-1 text-xs"><summary className="min-h-9 cursor-pointer font-medium">Ver antecedente</summary><p className="break-words text-muted-foreground">{row.evidence}</p></details>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p className={'text-xs '+(row.overdue?'font-medium text-foreground':'text-muted-foreground')}>
        {deadline?((row.sourceOverdue??row.overdue)?'Vencida desde ':'Plazo: ')+deadline:'Sin plazo registrado'}
      </p>
      <Link href={row.href} prefetch={false} aria-label={'Abrir: '+row.title} className="inline-flex min-h-9 items-center gap-1.5 rounded-sm text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {row.kind==='commitment'?'Abrir compromiso':row.href==='/dashboard/acciones'?'Ver en bandeja':'Abrir antecedente'} <ArrowRight aria-hidden="true" className="h-4 w-4"/>
      </Link>
    </div>
  </li>;
}

export function GeneralManagementPage() {
  const access=useModuleAccess();
  if(access.error)return <StatePanel tone="warning" title="No se pudieron verificar tus permisos"/>;
  if(!access.ready)return <StatePanel tone="loading" title="Cargando Gerencia"/>;
  if(!generalManagementMode(access))return <section className="space-y-3">
    <StatePanel tone="warning" title="Vista reservada a Gerencia General" description="No se mostraron antecedentes ni se cambiaron los permisos de tu cuenta."/>
    <Link href="/dashboard" className="text-sm font-medium text-primary underline underline-offset-4">Volver a mi espacio</Link>
  </section>;
  return <GeneralManagementHome access={access}/>;
}

export function GeneralManagementHome({access}:{access:ReturnType<typeof useModuleAccess>}) {
  const mode=generalManagementMode(access);
  const sessionKey=access.organizationId&&access.userId?[access.organizationId,access.userId] as const:null;
  const inbox=useSWR<GeneralManagementInbox>(mode&&sessionKey&&access.cargoId?['/api/actions/inbox',...sessionKey]:null,fetcher,{revalidateOnFocus:true,shouldRetryOnError:false});
  const commitments=useSWR<GeneralManagementCommitments>(mode&&sessionKey?['/api/actions/commitments',...sessionKey]:null,fetcher,{revalidateOnFocus:true,shouldRetryOnError:false});
  const [showMore,setShowMore]=useState(false);
  const [showClosed,setShowClosed]=useState(false);
  const [responsibilityFilter,setResponsibilityFilter]=useState<'all'|'own'|'escalation'>('all');
  const [agendaFilter,setAgendaFilter]=useState<'all'|'overdue'|'critical'>('all');
  const now=new Date();
  const agenda=buildGeneralManagementAgenda({inbox:inbox.error?null:inbox.data??null,commitments:commitments.error?null:commitments.data??null,
    cargoId:access.cargoId,userId:access.userId,day:chileDay.format(now),now:now.getTime()});
  const links=generalManagementAreaLinks(access.canView);
  const loading=inbox.isLoading||commitments.isLoading;
  const complete=agenda.inboxState==='available'&&agenda.commitmentState==='available';
  const alerts=[!inbox.isLoading&&agenda.inboxState!=='available'?'bandeja del cargo':null,
    !commitments.isLoading&&agenda.commitmentState!=='available'?'compromisos asignados':null].filter(Boolean);
  const refreshing=inbox.isValidating||commitments.isValidating;
  const overdueCount=agenda.rows.filter(row=>row.overdue).length;
  const criticalCount=agenda.rows.filter(row=>row.severity==='critical').length;
  const assignedCount=agenda.rows.filter(row=>row.kind!=='escalation'||row.followUp).length;
  const escalatedCount=agenda.rows.filter(row=>row.kind==='escalation'&&!row.followUp).length;
  const visibleRows=agenda.rows.filter(row=>(agendaFilter==='all'||(agendaFilter==='overdue'?row.overdue:row.severity==='critical'))&&(responsibilityFilter==='all'||(responsibilityFilter==='own'?(row.kind!=='escalation'||row.followUp):(row.kind==='escalation'&&!row.followUp))));
  const selectResponsibility=(value:'all'|'own'|'escalation')=>{setResponsibilityFilter(value);setShowMore(false);};
  const selectAgenda=(value:'all'|'overdue'|'critical')=>{setAgendaFilter(value);setResponsibilityFilter('all');setShowMore(false);};

  const agendaPanel=(
    <section aria-labelledby="gerencia-intervencion" className="min-w-0 space-y-3 rounded-md border p-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h2 id="gerencia-intervencion" tabIndex={-1} className="scroll-mt-20 text-base font-semibold">{mode==='admin_review'?'Hoy · Agenda de mi cuenta':'Mi agenda de decisiones'}</h2>
          <p className="mt-1 text-xs text-muted-foreground">Asignaciones y escalaciones a tu cargo.</p></div>
        <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="outline" type="button" onClick={()=>void Promise.all([inbox.mutate(),commitments.mutate()])} disabled={refreshing} className="self-start">
        <RefreshCw aria-hidden="true" className="h-4 w-4"/> {refreshing?'Actualizando…':'Actualizar agenda'}
      </Button>
        </div>
      </div>
      {complete&&!loading&&agenda.rows.length>0?<dl aria-label="Resumen de la agenda" className="grid grid-cols-3 gap-2">
        <div className="min-w-0 rounded-md bg-card p-2 sm:p-3"><dt className="text-xs text-muted-foreground">Pendientes</dt><dd className="text-lg font-semibold tabular-nums">{agenda.rows.length}</dd><button type="button" aria-pressed={agendaFilter==='all'} onClick={()=>selectAgenda('all')} className="mt-1 text-xs font-medium underline">Ver todos</button></div>
        <div className="min-w-0 rounded-md bg-card p-2 sm:p-3"><dt className="text-xs text-muted-foreground">Vencidos</dt><dd className={'text-lg font-semibold tabular-nums '+(overdueCount?'text-foreground':'')}>{overdueCount}</dd>{overdueCount>0&&<button type="button" aria-pressed={agendaFilter==='overdue'} onClick={()=>selectAgenda('overdue')} className="mt-1 min-h-9 text-xs font-medium underline">Revisar vencidos</button>}</div>
        <div className="min-w-0 rounded-md bg-card p-2 sm:p-3"><dt className="text-xs text-muted-foreground">Críticos</dt><dd className={'text-lg font-semibold tabular-nums '+(criticalCount?'text-destructive':'')}>{criticalCount}</dd>{criticalCount>0&&<button type="button" aria-pressed={agendaFilter==='critical'} onClick={()=>selectAgenda('critical')} className="mt-1 min-h-9 text-xs font-medium underline">Revisar críticos</button>}</div>
      </dl>:null}
      {alerts.length?<p role="status" className="rounded-md bg-card p-3 text-sm">Lectura incompleta: {alerts.join(' y ')}. Solo se muestran antecedentes comprobados; no significa que no haya pendientes.</p>:null}
      {loading&&!agenda.rows.length?<p role="status" className="rounded-md bg-card p-3 text-sm">Consultando la agenda…</p>:null}
      {!loading&&complete&&!agenda.rows.length?<p className="rounded-md bg-card p-3 text-sm">No hay pendientes directos ni escalados en tu agenda actual.</p>:null}
      {agenda.rows.length>0&&<div className="flex flex-wrap gap-2" aria-label="Filtrar por responsabilidad en agenda">
        {([{key:'all',label:'Toda la agenda',count:agenda.rows.length},{key:'own',label:'A mi cargo / asignados',count:assignedCount},{key:'escalation',label:'Escalaciones para revisar',count:escalatedCount}] as const).map(item=><button key={item.key} type="button" aria-pressed={responsibilityFilter===item.key} onClick={()=>selectResponsibility(item.key)} className={'min-h-10 rounded-md border px-3 text-xs '+(responsibilityFilter===item.key?'bg-card font-semibold':'')}>{item.label} · {item.count}</button>)}
      </div>}
      {agendaFilter!=='all'&&<p className="text-sm">{agendaFilter==='overdue'?'Compromisos vencidos':'Prioridades críticas'} · {visibleRows.length}</p>}
      {visibleRows.length>0&&<ul className="space-y-2">{visibleRows.slice(0,showMore?12:3).map(row=><DecisionCard key={row.id} row={row}/>)}</ul>}
      {(agendaFilter!=='all'||responsibilityFilter!=='all')&&!visibleRows.length&&<p className="text-sm text-muted-foreground">Sin resultados en este filtro.</p>}
      {showMore&&visibleRows.length>12?<p className="text-xs text-muted-foreground">Mostrando 12 prioridades. El resto sigue en la bandeja de acciones.</p>:null}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {visibleRows.length>3?<button type="button" aria-expanded={showMore} className="min-h-9 text-primary underline underline-offset-4" onClick={()=>setShowMore(!showMore)}>
          {showMore?'Volver a las tres prioridades':'Ver más pendientes'}
        </button>:null}
        <Link href="/dashboard/acciones?scope=mine" className="inline-flex min-h-9 items-center gap-1 font-medium underline underline-offset-4">Abrir bandeja de acciones <ArrowRight aria-hidden="true" className="h-4 w-4"/></Link>
      </div>
      {agenda.commitmentState==='available'&&<details className="border-t pt-2 text-sm" open={showClosed} onToggle={event=>setShowClosed(event.currentTarget.open)}>
        <summary className="min-h-10 cursor-pointer font-medium">Compromisos cerrados · {agenda.closedRows.length}</summary>
        {showClosed&&(agenda.closedRows.length?<ul className="space-y-2">{agenda.closedRows.slice(0,12).map(row=><DecisionCard key={row.id} row={row}/>)}</ul>:<p className="text-xs text-muted-foreground">Sin cierres registrados en la lectura de tus compromisos.</p>)}
        {showClosed&&agenda.closedRows.length>12&&<Link href="/dashboard/acciones?scope=mine" className="text-xs underline">Consultar el resto en Acciones</Link>}
      </details>}
      {agenda.generatedAt?<p className="text-xs text-muted-foreground">Agenda personal consultada: {chileClock.format(new Date(agenda.generatedAt))} (Chile).</p>:null}
    </section>
  );

  const periodPanel=access.canView('prod_operaciones')?<MinasPlantaBoard/>:null;
  const dataPanel=<>
    <ManagementModuleSummary modules={links} session={sessionKey}/>
    {mode==='general_manager'&&<GerenciaProjectEvidenceCoverage session={sessionKey} canOpen={access.canView('prod_topografia')||access.canView('fin_finanzas')}/>}
  </>;

  return <main className="mx-auto w-full max-w-6xl space-y-5" aria-label="Gerencia General">
    <header className="flex flex-col gap-2 border-b pb-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="text-xs font-medium text-primary">MOTIL · Dirección</p>
        <h1 className="mt-0.5 font-heading text-2xl font-light tracking-tight">Gerencia General</h1>
        <p className="mt-1 max-w-xl text-xs text-muted-foreground">Operación, resultados y decisiones.</p>
        {mode==='admin_review'&&<p className="mt-2 text-xs text-muted-foreground">Vista de administración: la agenda corresponde a tu cuenta. No representa los pendientes de otro cargo.</p>}
      </div>
      <nav aria-label="Accesos de Gerencia" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
        {mode==='general_manager'&&<Link href="#gerencia-acciones" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline">Ver acciones</Link>}
        {mode!=='general_manager'&&<Link href="#gerencia-intervencion" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline">Mi agenda</Link>}
        <Link href={MANAGEMENT_PROFILE_HREF} prefetch={false} className="inline-flex min-h-11 items-center gap-2 rounded bg-muted px-3 text-sm font-medium hover:bg-muted/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <UserRound aria-hidden="true" className="size-4"/> Perfil y accesos
        </Link>
      </nav>
    </header>

    {mode==='general_manager'?<ExecutiveFocus session={sessionKey} agenda={agendaPanel} dataSections={dataPanel} periodSummary={periodPanel} financeAllowed={access.canView('fin_finanzas')}/>:<>{periodPanel}{dataPanel}{agendaPanel}</>}
  </main>;
}
