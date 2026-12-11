'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { WhatsappActivityMode, WhatsappActivityFeed } from '@/lib/messages/whatsapp-operational-projection.mjs';
import type { DailyReportSummary } from '@/lib/maintenance/daily-report-summary';

type Payload=WhatsappActivityFeed & {sourceLimitReached?:boolean;scopeLimited?:boolean;canViewEvidence?:boolean;mailSummary?:DailyReportSummary|null};
const titles:Record<WhatsappActivityMode,string>={
  overview:'Resumen operacional del día',plant:'Resumen diario de planta',
  mine:'Resumen diario de mina',dispatch:'Resumen diario de despachos',
  drilling:'Resumen diario de sondajes',maintenance:'Resumen diario de mantenimiento',
};
const count=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('es-CL');
const date=(value:string)=>value.split('-').reverse().join('-');
const when=(value:string|null|undefined)=>value?new Date(value).toLocaleString('es-CL',{
  timeZone:'America/Santiago',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'
}):'Sin fecha informada';
const fetcher=async(url:string):Promise<Payload>=>{
  const response=await fetch(url,{credentials:'include',cache:'no-store'});
  if(!response.ok)throw new Error(response.status===403?'Acceso no disponible':'No se pudo consultar el resumen.');
  const payload=await response.json();
  if(!payload.dailySummary)throw new Error('No se pudo consultar el resumen.');
  return payload;
};
export function WhatsappOperationalUpdates({mode='overview'}:{mode?:WhatsappActivityMode}){
  const {data,error,isLoading,mutate}=useSWR<Payload>(
    '/api/produccion/whatsapp-activity?mode='+encodeURIComponent(mode),fetcher,
    {refreshInterval:300000,revalidateOnFocus:true,revalidateOnReconnect:true,refreshWhenHidden:false,dedupingInterval:60000});
  const summary=data?.dailySummary;
  const mail=data?.mailSummary;
  const availableMail=mail?.state==='available';
  return <section aria-label={titles[mode]} className="rounded-lg border border-border bg-card px-4 py-3 sm:px-5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="text-base font-semibold">{titles[mode]}</h2>
      {summary?.date?<span className="text-xs text-muted-foreground">{date(summary.date)}</span>:null}
    </div>
    {isLoading?<p role="status" className="mt-2 text-sm text-muted-foreground">Consultando novedades…</p>:null}
    {error?<div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <p role="alert" className="text-sm text-muted-foreground">No se pudo actualizar el resumen.</p>
      <Button size="sm" variant="ghost" onClick={()=>void mutate()}>Reintentar</Button>
    </div>:null}
    {!error&&summary?<div className="mt-3 space-y-2 text-sm">
      {availableMail?<><p className="font-medium">{count(mail.reports)} versiones de reportes diarios recibidas</p>
        <p className="text-muted-foreground">{count(mail.linked)} de {count(mail.observations)} registros vinculados a equipos{(mail.observations??0)>(mail.linked??0)?<> · <span className="text-foreground">{count((mail.observations??0)-(mail.linked??0))} sin vínculo válido</span></>:null}.</p></>:null}
      {mail?.state==='unavailable'?<p className="text-muted-foreground">No fue posible comprobar los reportes diarios.</p>:null}
      {!data.scopeLimited?<p>{summary.observations>0?<><span className="font-medium">{count(summary.reports)} reportes con novedades</span>{summary.pending>0?<> · {count(summary.pending)} bloques informados como pendientes</>:null}.</>:<>Sin novedades clasificadas hoy.</>}</p>:null}
      {data.scopeLimited?<p className="text-xs text-muted-foreground">Se muestran los reportes de tu faena. Las novedades sin faena confirmada no se incluyen.</p>:null}
      {!data.scopeLimited&&data.sourceLimitReached?<p className="text-xs text-muted-foreground">Resumen de las fuentes recientes disponibles; cobertura no exhaustiva.</p>:null}
      <p className="text-xs text-muted-foreground">Información reportada; no certifica la ejecución ni reemplaza el estado validado.</p>
      <details className="group border-t border-border pt-2">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-sm py-1 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
          Ver más <ChevronDown aria-hidden className="h-4 w-4 transition-transform group-open:rotate-180"/>
        </summary>
        <div className="space-y-3 pt-2">
          {availableMail&&mail.mines.length>0?<div className="divide-y divide-border">
            {mail.mines.map(mine=><div key={mine.mine} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
              <span className="font-medium">{mine.mine}</span>
              <span className="text-xs text-muted-foreground">{count(mine.linked)} de {count(mine.observations)} registros vinculados · {count(mine.reports)} versiones</span>
            </div>)}
          </div>:null}
          {!data.scopeLimited?<><p className="text-xs text-muted-foreground">Última novedad: {when(data.latestReportedAt)}</p>
            <div className="divide-y divide-border">{summary.categories.map(category=><div key={category.label} className="space-y-1 py-2">
              <p className="font-medium">{category.label}</p>
              <p className="text-xs text-muted-foreground">{count(category.observations)} bloques informados · {count(category.pending)} pendientes · {count(category.planned)} planificados · {count(category.reportedDone)} declarados realizados · {count(category.unclear)} por corroborar</p>
            </div>)}</div>
          </>:null}
          {mode==='maintenance'&&availableMail?<Link prefetch={false} href="/dashboard/mantenimiento/disponibilidad" className="text-sm underline underline-offset-2">Consultar disponibilidad</Link>:null}
          {data.canViewEvidence?<p><Link prefetch={false} href="/dashboard/admin/whatsapp" className="text-sm underline underline-offset-2">Ver respaldo de mensajería</Link></p>:null}
        </div>
      </details>
    </div>:null}
  </section>;
}
