'use client';

import Link from 'next/link';
import {useSearchParams} from 'next/navigation';
import useSWR from 'swr';
import {ArrowLeft,ArrowRight} from 'lucide-react';
import {useModuleAccess} from '@/hooks/use-module-access';
import {StatePanel} from '@/components/ui/state-panel';
import {Button} from '@/components/ui/button';
import {readManagementMetric} from '@/lib/dashboard/management-module-metrics.mjs';
import {LEGAL_MANAGEMENT_HREF,contractDeadlineLabels,type ContractDeadlineResult,type ContractTiming} from '@/lib/legal/management-contract-deadlines.mjs';

const date = new Intl.DateTimeFormat('es-CL',{timeZone:'UTC',dateStyle:'medium'});
const formatDay = (d:string) => date.format(new Date(d+'T12:00:00Z'));
const statusLabels:Record<string,string> = {new:'Nuevo',in_review:'En revisión',action_required:'Acción requerida',waiting_area:'Esperando otra área'};
const get = async ([url]:readonly [string,string,string]):Promise<ContractDeadlineResult> => {
  const response = await fetch(url,{credentials:'include',cache:'no-store'});
  if (!response.ok) throw new Error('Corte no verificado');
  return response.json();
};

export function ContractDeadlinesReview() {
  const access = useModuleAccess();
  const params = useSearchParams();
  const intent = params.get('plazo');
  const filter = intent&&Object.hasOwn(contractDeadlineLabels,intent)?intent as ContractTiming:null;
  const view = access.ready && access.canView('legal_modulo') && access.organizationId && access.userId;
  const {data,error,isLoading,mutate} = useSWR(view ? ['/api/legal/cases/contract-deadlines',access.organizationId!,access.userId!] as const : null,get,
    {revalidateOnFocus:true,refreshInterval:120_000,shouldRetryOnError:false});
  if (!access.ready) return <StatePanel tone={access.error?'error':'loading'} title={access.error?'No se pudieron verificar tus permisos':'Verificando acceso a Legal'}/>;
  if (!view) return <StatePanel tone="warning" title="Sin acceso al módulo Legal"/>;
  const verified = !error&&data&&readManagementMetric('legal',data,Date.now())&&Array.isArray(data.rows)&&data.rows.length===data.total;
  const rows = verified?data.rows.filter(row=>!filter||row.timing===filter):null;
  return <main className="mx-auto max-w-5xl space-y-4">
    <Link href="/dashboard/gerencia" prefetch={false} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium"><ArrowLeft aria-hidden="true" className="size-4"/> Volver a Gerencia</Link>
    <header className="space-y-2 rounded-lg bg-muted/55 p-5">
      <p className="text-xs text-muted-foreground">Legal · Contratos</p>
      <h1 className="font-heading text-2xl font-light">Plazos contractuales</h1>
      <p className="text-sm text-muted-foreground">Casos abiertos de revisión y vencimiento. Se muestra la fecha registrada en cada caso; consultar esta vista no sincroniza ni cambia expedientes.</p>
      {verified&&<p className="text-xs text-muted-foreground">Corte del {formatDay(data.asOf)} · Chile</p>}
    </header>
    <nav aria-label="Filtrar por plazo" className="flex flex-wrap items-center gap-2">
      {[[null,'Todos los casos'],...Object.entries(contractDeadlineLabels)].map(([key,label])=><Link key={key??'all'}
        href={key?LEGAL_MANAGEMENT_HREF+'?plazo='+key:LEGAL_MANAGEMENT_HREF} aria-current={key===filter?'page':undefined}
        prefetch={false} className={'inline-flex min-h-10 items-center rounded-md px-3 text-sm '+(key===filter?'bg-muted font-medium':'hover:bg-muted/60')}>
        {label}
      </Link>)}
    </nav>
    {rows===null ? <div className="space-y-3">
      <StatePanel tone={isLoading?'loading':'error'} title={isLoading?'Consultando casos contractuales':'No se pudo verificar el corte contractual'}/>
      {!isLoading&&<Button variant="outline" type="button" onClick={()=>void mutate()}>Reintentar</Button>}
    </div>:rows.length===0?<p className="rounded-md bg-muted/40 p-4 text-sm">No hay casos en este corte y filtro.</p>:
      <ul className="space-y-2">{rows.map(row=><li key={row.id} className="flex flex-wrap justify-between gap-3 rounded-md bg-muted/40 p-4">
        <div className="min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">{row.kind} · {statusLabels[row.status]??row.status}</p>
          <p className="break-words font-medium">{row.title}</p>
          <p className="text-sm text-muted-foreground">{row.owner??'Responsable no registrado'}</p>
        </div>
        <div className="text-sm">
          <p className="font-medium">{row.due?formatDay(row.due):'Sin fecha'}</p>
          <p className="text-xs text-muted-foreground">{contractDeadlineLabels[row.timing]}</p>
        </div>
      </li>)}</ul>}
    <Link href="/dashboard/legal/casos" prefetch={false} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium">
      Abrir flujo de casos de Legal <ArrowRight aria-hidden="true" className="size-4"/>
    </Link>
  </main>;
}
