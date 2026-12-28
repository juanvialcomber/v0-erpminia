'use client';

import Link from 'next/link';
import {useState} from 'react';
import useSWR from 'swr';
import {ArrowLeft,ArrowRight,FileCheck2} from 'lucide-react';
import {useModuleAccess} from '@/hooks/use-module-access';
import {Button} from '@/components/ui/button';
import {StatePanel} from '@/components/ui/state-panel';
import {projectChileDate,projectEvidenceLabels,validProgressCut,type ProgressEvidenceSnapshot,type ProgressEvidenceState} from '@/lib/project-control/progress-evidence.mjs';

const pct = new Intl.NumberFormat('es-CL',{style:'percent',maximumFractionDigits:2});
const date = new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const formatDay=(value:string)=>date.format(new Date(value+'T12:00:00Z'));
const tones={documented:'bg-emerald-700/80 dark:bg-emerald-300/70',reference:'bg-slate-500 dark:bg-slate-400/75',review:'bg-amber-600 dark:bg-amber-300/80',missing:'bg-stone-500/70 dark:bg-stone-500'};
const read=async ([url]:readonly [string,string,string]):Promise<ProgressEvidenceSnapshot>=>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  if(response.status===403)throw new Error('Tu cuenta no tiene acceso a la evidencia de esta cartera.');
  if(!response.ok)throw new Error('El corte no está verificado. No se muestran cifras parciales.');
  const data=await response.json();
  if(data?.source!=='motil_project_progress'||!Array.isArray(data.entries)||data.entries.length!==data.total||
    !validProgressCut(data.cut,data.today))throw new Error('La cartera devuelta no corresponde a un corte verificable.');
  return data;
};

export function ProjectEvidenceWorkspace({initial={cut:null,filter:'all'}}:{initial?:{cut:string|null;filter:ProgressEvidenceState|'all'}}={}){
  const access=useModuleAccess();
  const eligible=access.ready&&(access.canView('prod_topografia')||access.canView('fin_finanzas'));
  const session=eligible&&access.userId&&access.organizationId?[access.organizationId,access.userId] as const:null;
  const [cut,setCut]=useState<string|null>(initial.cut);
  const [requested,setRequested]=useState(initial.cut??'');
  const [filter,setFilter]=useState<ProgressEvidenceState|'all'>(initial.filter);
  const [formError,setFormError]=useState(false);
  const url='/api/project-control/progress-evidence'+(cut?'?corte='+encodeURIComponent(cut):'');
  const {data,isLoading,error,mutate}=useSWR(session?[url,...session] as const:null,read,
    {revalidateOnFocus:true,shouldRetryOnError:false});
  if(access.error)return <StatePanel tone="error" title="No se pudieron verificar tus permisos"/>;
  if(!access.ready)return <StatePanel tone="loading" title="Verificando acceso a la cartera"/>;
  if(!session)return <StatePanel tone="warning" title="La evidencia de avance requiere acceso a Ingeniería o Finanzas"/>;
  const snapshot=!error&&data&&(!cut||data.cut===cut)?data:null;
  const rows=snapshot?.entries.filter(item=>filter==='all'||item.status===filter);
  const back=snapshot?.area==='engineering'?'/dashboard/ingenieria/proyectos':
    snapshot?.area==='finance'?'/dashboard/finanzas/proyectos-inversiones':'/dashboard';

  return <main className="mx-auto max-w-6xl space-y-5">
    <Link href={back} prefetch={false} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium">
      <ArrowLeft aria-hidden="true" className="size-4"/> Volver a {snapshot?'proyectos':'mi espacio'}
    </Link>
    <header className="space-y-2 rounded-lg bg-muted/50 p-5 sm:p-6">
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><FileCheck2 className="size-4" aria-hidden="true"/> Ingeniería y Finanzas · Cartera</p>
      <h1 className="font-heading text-2xl font-light sm:text-3xl">Evidencia de avance físico</h1>
      <p className="max-w-3xl text-sm text-muted-foreground">Última observación fechada hasta el corte elegido. Se consulta con los respaldos registrados hoy; no es una foto histórica del sistema ni un cierre oficial.</p>
    </header>
    <form className="flex flex-wrap items-end gap-3 rounded-lg bg-muted/35 p-4" onSubmit={event=>{
      event.preventDefault();
      if(!validProgressCut(requested,snapshot?.today??projectChileDate())){setFormError(true);return;}
      setFormError(false);setFilter('all');if(requested===cut)void mutate();else setCut(requested);
    }}>
      <label className="grid gap-1.5 text-sm font-medium">Fecha de corte
        <input type="date" value={requested||cut||snapshot?.cut||''} max={snapshot?.today??projectChileDate()} min="2000-01-01"
          onChange={event=>{setRequested(event.target.value);setFormError(false);}} required
          className="min-h-11 rounded-md bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"/>
      </label>
      <Button type="submit">Consultar corte</Button>
      {cut&&<Button type="button" variant="ghost" onClick={()=>{setCut(null);setRequested('');setFilter('all');setFormError(false);}}>Volver al corte de hoy</Button>}
      {formError&&<p role="alert" className="basis-full text-sm">Usa una fecha de corte válida, no posterior a hoy en Chile.</p>}
    </form>
    {!snapshot?<div className="space-y-2">
      <StatePanel tone={isLoading?'loading':'error'} title={isLoading?'Consultando la cartera':'Evidencia no disponible'} description={error?.message}/>
      {!isLoading&&<Button type="button" variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}
    </div>:<>
      <section aria-label="Cobertura de avance" className="space-y-3 rounded-lg bg-muted/50 p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-medium">{snapshot.total} {snapshot.total===1?'proyecto consultado':'proyectos consultados'}</h2>
          <p className="text-xs text-muted-foreground">Corte: {formatDay(snapshot.cut)} · Chile</p>
        </div>
        {snapshot.total>0&&<div aria-hidden="true" className="flex h-2.5 gap-px overflow-hidden rounded-sm bg-muted">
          {(Object.keys(projectEvidenceLabels) as ProgressEvidenceState[]).filter(key=>snapshot.counts[key]>0).map(key=><span key={key} className={tones[key]} style={{flexBasis:0,flexGrow:snapshot.counts[key]}}/>)}
        </div>}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar proyectos por evidencia">
          <Button type="button" variant={filter==='all'?'secondary':'ghost'} onClick={()=>setFilter('all')} aria-pressed={filter==='all'}>Todos · {snapshot.total}</Button>
          {(Object.keys(projectEvidenceLabels) as ProgressEvidenceState[]).map(key=><Button key={key} type="button"
            variant={filter===key?'secondary':'ghost'} onClick={()=>setFilter(key)} aria-pressed={filter===key}>
            <span aria-hidden="true" className={'size-2 rounded-sm '+tones[key]}/>{projectEvidenceLabels[key]} · {snapshot.counts[key]}
          </Button>)}
        </div>
        <p className="text-xs text-muted-foreground">“Respaldo coincidente” compara el identificador y la huella registrada del documento. No certifica el avance ni descarga el archivo. Esta vista no mide gasto ni presupuesto.</p>
      </section>
      {!rows?.length?<p className="rounded-md bg-muted/40 p-4 text-sm">No hay proyectos en este corte y filtro.</p>:
        <ul className="space-y-2" aria-label="Proyectos del corte">
          {rows.map(row=><li key={row.id} className="grid gap-3 rounded-md bg-muted/35 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start">
            <div className="min-w-0"><h3 className="break-words font-medium">{row.name}</h3>
              <p className="mt-1 text-xs text-muted-foreground">{row.area??'Área no registrada'} · {projectEvidenceLabels[row.status]}</p>
              <p className="mt-2 text-sm tabular-nums">{row.percent===null?'Avance no informado':pct.format(row.percent/100)}{row.observedOn?' · '+formatDay(row.observedOn):''}</p>
            </div>
            <div className="min-w-0 text-xs text-muted-foreground">
              <p className="break-words">{row.reference??'Sin referencia al corte'}</p>
              {row.documentName&&<p className="mt-1 break-words font-medium text-foreground">{row.documentName}</p>}
            </div>
            {row.href&&<Link href={row.href} prefetch={false} aria-label={'Abrir proyecto '+row.name} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium">
              Abrir proyecto <ArrowRight aria-hidden="true" className="size-4"/>
            </Link>}
          </li>)}
        </ul>}
    </>}
  </main>;
}
