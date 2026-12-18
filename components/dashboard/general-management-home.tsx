'use client';

import Link from 'next/link';
import {useState} from 'react';
import useSWR from 'swr';
import {ArrowRight,RefreshCw} from 'lucide-react';
import {useModuleAccess} from '@/hooks/use-module-access';
import {Button} from '@/components/ui/button';
import {StatePanel} from '@/components/ui/state-panel';
import {GeneralManagementFollowupPanel} from './general-management-followup';
import {canReadOrganizationGantt} from '@/lib/gerencia/general-management-followup.mjs';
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
  const deadline=row.dueDate?dateOnly.format(new Date(row.dueDate+'T12:00:00Z')):row.dueAt?chileClock.format(new Date(row.dueAt)):null;
  return <li className="min-w-0 rounded-md bg-card p-4">
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className={'rounded px-2 py-1 font-medium '+styles[row.severity]}>{severity[row.severity]}</span>
      <span className="text-muted-foreground">{labels[row.kind]} · {row.source}</span>
      {row.blocked&&<span className="font-medium">Bloqueado</span>}
    </div>
    <p className="mt-2 break-words font-medium">{row.title}</p>
    <p className="mt-1 break-words text-sm text-muted-foreground">{row.detail}</p>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p className={'text-xs '+(row.overdue?'font-medium text-destructive':'text-muted-foreground')}>
        {deadline?(row.overdue?'Vencida desde ':'Plazo: ')+deadline:'Sin plazo registrado'}
      </p>
      <Link href={row.href} prefetch={false} aria-label={'Abrir: '+row.title} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline">
        Abrir antecedente <ArrowRight aria-hidden="true" className="h-4 w-4"/>
      </Link>
    </div>
  </li>;
}

export function GeneralManagementPage() {
  const access=useModuleAccess();
  if(access.error)return <StatePanel tone="error" title="No se pudieron verificar tus permisos"/>;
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
  const now=new Date();
  const agenda=buildGeneralManagementAgenda({inbox:inbox.error?null:inbox.data??null,commitments:commitments.error?null:commitments.data??null,
    cargoId:access.cargoId,userId:access.userId,day:chileDay.format(now),now:now.getTime()});
  const links=generalManagementAreaLinks(access.canView,access.isAdmin);
  const loading=inbox.isLoading||commitments.isLoading;
  const complete=agenda.inboxState==='available'&&agenda.commitmentState==='available';
  const alerts=[!inbox.isLoading&&agenda.inboxState!=='available'?'bandeja del cargo':null,
    !commitments.isLoading&&agenda.commitmentState!=='available'?'compromisos asignados':null].filter(Boolean);
  const refreshing=inbox.isValidating||commitments.isValidating;

  return <main className="mx-auto w-full max-w-6xl space-y-6" aria-label="Gerencia General">
    <header className="flex flex-col gap-4 rounded-lg bg-muted/40 p-5 sm:flex-row sm:items-end sm:justify-between sm:p-6">
      <div>
        <p className="text-xs font-medium text-primary">MOTIL · Dirección</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Gerencia General</h1>
        <p className="mt-2 max-w-xl text-sm text-muted-foreground">Revisa lo que requiere tu intervención y abre el antecedente en su módulo.</p>
        {mode==='admin_review'&&<p className="mt-2 text-xs text-muted-foreground">Vista de administración: la agenda corresponde a tu cuenta. No representa los pendientes de otro cargo.</p>}
      </div>
      <Button size="sm" variant="outline" type="button" onClick={()=>void Promise.all([inbox.mutate(),commitments.mutate()])} disabled={refreshing} className="self-start sm:self-auto">
        <RefreshCw aria-hidden="true" className="h-4 w-4"/> {refreshing?'Actualizando…':'Actualizar'}
      </Button>
    </header>

    <section aria-labelledby="gerencia-intervencion" className="space-y-3 rounded-lg bg-muted/40 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h2 id="gerencia-intervencion" className="text-lg font-semibold">{mode==='admin_review'?'Agenda de mi cuenta':'Requiere mi intervención'}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Primero las decisiones críticas, luego las vencidas.</p></div>
        {complete&&!loading?<span className="text-sm font-medium tabular-nums">{agenda.rows.length} {agenda.rows.length===1?'pendiente':'pendientes'}</span>:null}
      </div>
      {alerts.length?<p role="status" className="rounded-md bg-card p-3 text-sm">Lectura incompleta: {alerts.join(' y ')}. Solo se muestran antecedentes comprobados; no significa que no haya pendientes.</p>:null}
      {loading&&!agenda.rows.length?<p role="status" className="rounded-md bg-card p-3 text-sm">Consultando la agenda…</p>:null}
      {!loading&&complete&&!agenda.rows.length?<p className="rounded-md bg-card p-3 text-sm">No hay pendientes directos ni escalados en tu agenda actual.</p>:null}
      {agenda.rows.length>0&&<ul className="space-y-2">{agenda.rows.slice(0,showMore?12:3).map(row=><DecisionCard key={row.id} row={row}/>)}</ul>}
      {showMore&&agenda.rows.length>12?<p className="text-xs text-muted-foreground">Mostrando 12 prioridades. El resto sigue en la bandeja de acciones.</p>:null}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {agenda.rows.length>3?<button type="button" aria-expanded={showMore} className="min-h-9 text-primary underline underline-offset-4" onClick={()=>setShowMore(!showMore)}>
          {showMore?'Volver a las tres prioridades':'Ver más pendientes'}
        </button>:null}
        <Link href="/dashboard/acciones" className="inline-flex min-h-9 items-center gap-1 font-medium underline underline-offset-4">Abrir bandeja de acciones <ArrowRight aria-hidden="true" className="h-4 w-4"/></Link>
      </div>
      {agenda.generatedAt?<p className="text-xs text-muted-foreground">Bandeja del cargo consultada: {chileClock.format(new Date(agenda.generatedAt))} (Chile).</p>:null}
    </section>

    <GeneralManagementFollowupPanel canRead={canReadOrganizationGantt(access)} session={sessionKey} day={chileDay.format(now)}/>

    {links.length>0&&<section aria-labelledby="gerencia-seguimiento" className="space-y-3">
      <div><h2 id="gerencia-seguimiento" className="text-lg font-semibold">Accesos a los módulos</h2>
        <p className="mt-1 text-sm text-muted-foreground">El detalle, los indicadores y las acciones se mantienen en cada módulo.</p></div>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {links.map(link=><li key={link.href} className="min-w-0">
          <Link href={link.href} prefetch={false} className="flex h-full min-h-16 items-center justify-between gap-3 rounded-md bg-muted/40 p-3 hover:bg-muted/65">
            <span><span className="block font-medium">{link.label}</span><span className="mt-1 block text-xs text-muted-foreground">{link.detail}</span></span>
            <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground"/>
          </Link>
        </li>)}
      </ul>
    </section>}
  </main>;
}
