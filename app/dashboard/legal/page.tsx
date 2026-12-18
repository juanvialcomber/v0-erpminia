'use client';

import { CanonicalWorkbookReview } from '@/components/project-control/canonical-workbook-review';
import { SharedProjectPortfolio } from '@/components/project-control/shared-project-portfolio';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, BellRing, CheckCircle2, ChevronDown, CircleDollarSign, FolderCheck, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const fetcher = async (url: string) => {
  const response = await fetch(url, { credentials: 'include' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No fue posible cargar Legal');
  return payload;
};

type EeccCoverage = { period:string; summary:{registered:number;with_folder:number;without_folder:number;in_review:number;approved:number} };
type InboxItem = {
  id:string; area:string; title:string; detail:string|null; due_date:string|null; days_until:number|null;
  overdue:boolean; timing_state:'overdue'|'due_soon'|'on_track'|'no_due_date'; priority:'critical'|'high'|'medium'|'low';
  owner:string|null; evidence_status:string; management_ready?:boolean; source_href:string; next_action:string;
};
type InboxPayload = { data?:InboxItem[]; summary?:{total:number;overdue:number;due_next_7_days:number;waiting_signatures:number;evidence_pending:number;ready_for_management:number}; warnings?:string[] };
type ContractControlPayload = { summary:{contracts:number;contracts_red:number;contracts_yellow:number;contracts_green:number} };
type LegalNotificationsPayload = { summary:{total:number;unread:number} };

const deadlineLabel = (item: InboxItem) => {
  if (item.overdue) return item.days_until !== null && item.days_until < -1
    ? `Vencido hace ${-item.days_until} días` : 'Vencido';
  if (item.days_until === 0) return 'Vence hoy';
  if (item.days_until === 1) return 'Vence mañana';
  if (item.days_until !== null && item.days_until <= 7) return `Vence en ${item.days_until} días`;
  return null;
};

const shortcutClass = 'group flex min-h-32 flex-col justify-between rounded-lg bg-muted/40 p-4 transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default function LegalPage() {
  const { data: inboxData, error: inboxError, mutate: mutateInbox } = useSWR<InboxPayload>('/api/legal/inbox', fetcher, { revalidateOnFocus:false });
  const { data: coverage, error: coverageError } = useSWR<EeccCoverage>('/api/legal/eecc-coverage', fetcher, { revalidateOnFocus:false });
  const { data: legalNotifications, error: notificationError } = useSWR<LegalNotificationsPayload>('/api/legal/notifications', fetcher, { revalidateOnFocus:false });
  const { data: contractControl, error: contractControlError } = useSWR<ContractControlPayload>('/api/legal/contract-payment-control', fetcher, { revalidateOnFocus:false });

  const warnings = inboxData?.warnings ?? [];
  const partial = warnings.length > 0;
  const summary = inboxError ? undefined : inboxData?.summary;
  const contractAttention = contractControl
    ? contractControl.summary.contracts_red + contractControl.summary.contracts_yellow : null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 rounded-xl bg-muted/40 px-5 py-5 sm:px-7 sm:py-6">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Legal · Elías</p>
          <h1 className="mt-1 text-3xl font-normal tracking-tight">Hoy</h1>
          <p className="mt-2 text-sm text-muted-foreground">Empieza por lo que requiere acción. Los antecedentes quedan abajo.</p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href="/dashboard/legal/inbox">Ver todos los pendientes <ArrowRight aria-hidden="true" className="ml-1 h-4 w-4" /></Link>
        </Button>
      </header>

      <section aria-labelledby="now-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Prioridad</p>
            <h2 id="now-title" className="mt-0.5 text-lg font-semibold">Ahora</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Máximo tres asuntos, ordenados por urgencia y siguiente acción.</p>
          </div>
          {summary ? <p className="text-xs tabular-nums text-muted-foreground">
            {summary.total} {summary.total === 1 ? 'abierto' : 'abiertos'}{partial ? ' en fuentes disponibles' : ''}{summary.overdue > 0 ? ` · ${summary.overdue} ${summary.overdue === 1 ? 'vencido' : 'vencidos'}` : ''}
          </p> : null}
        </div>

        {!inboxError && partial ? (
          <div role="status" className="flex gap-2 rounded-md bg-amber-500/10 px-4 py-3 text-sm">
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <div><p className="font-medium">Vista parcial de pendientes</p><p className="mt-1 text-muted-foreground">{warnings.join(' ')}</p></div>
          </div>
        ) : null}
        {inboxError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-4 py-3 text-sm">
            <span className="text-red-800 dark:text-red-200">No se pudo actualizar el trabajo pendiente.</span>
            <Button size="sm" variant="outline" onClick={() => void mutateInbox()}>Reintentar</Button>
          </div>
        ) : !inboxData?.data ? (
          <p role="status" className="rounded-lg bg-muted/40 px-4 py-5 text-sm text-muted-foreground">Ordenando prioridades…</p>
        ) : inboxData.data.length ? (
          <ol className="grid gap-2">
            {inboxData.data.slice(0,3).map((item,index)=>{
              const deadline = deadlineLabel(item);
              return (
                <li key={item.id} className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-lg bg-muted/40 p-4 sm:grid-cols-[2rem_minmax(0,1fr)_auto]">
                  <span aria-hidden="true" className="grid h-8 place-items-center rounded-md bg-muted font-mono text-xs font-semibold text-muted-foreground">{String(index+1).padStart(2,'0')}</span>
                  <div className="min-w-0 break-words">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className="font-medium text-muted-foreground">{item.area}</span>
                      {deadline ? <span className={cn('rounded-sm px-1.5 py-0.5 font-medium', item.overdue
                        ? 'bg-red-500/10 text-red-800 dark:text-red-200' : 'bg-amber-500/10 text-amber-800 dark:text-amber-200')}>{deadline}</span> : null}
                      {item.management_ready ? <span className="font-medium">Listo para Gerencia</span> : null}
                    </div>
                    <h3 className="mt-1 text-sm font-semibold">{item.title}</h3>
                    <p className="mt-1.5 text-sm"><span className="font-medium">Siguiente acción:</span> {item.next_action}</p>
                    {item.owner || item.detail ? <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                      {item.owner ? `Responsable: ${item.owner}` : ''}{item.owner && item.detail ? ' · ' : ''}{item.detail}
                    </p> : null}
                  </div>
                  <Button asChild size="sm" variant="ghost" className="col-start-2 justify-self-start px-2 sm:col-start-3 sm:self-center">
                    <Link href={item.source_href} aria-label={`Abrir: ${item.title}`}>Abrir <ArrowRight aria-hidden="true" className="ml-1 h-4 w-4" /></Link>
                  </Button>
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="flex items-center gap-2 rounded-lg bg-muted/40 px-4 py-5 text-sm text-muted-foreground">
            {partial ? null : <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />}
            {partial ? 'Sin asuntos detectados en las fuentes que respondieron.' : 'No hay asuntos abiertos en las fuentes disponibles.'}
          </div>
        )}
      </section>

      <section aria-labelledby="legal-exceptions" className="space-y-2">
        <h2 id="legal-exceptions" className="text-sm font-semibold">Excepciones operativas</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          <Link href="/dashboard/legal/avances-pagos" className={shortcutClass}>
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><CircleDollarSign aria-hidden="true" className="h-4 w-4 shrink-0" />Contratos<ArrowRight aria-hidden="true" className="ml-auto h-4 w-4 shrink-0" /></span>
            <span className="mt-3 block text-sm font-semibold">
              {contractControlError ? 'Revisión no disponible' : contractAttention !== null ? (contractAttention === 1 ? '1 requiere atención' : `${contractAttention} requieren atención`) : 'Revisando contratos…'}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              {!contractControlError && contractControl ? `${contractControl.summary.contracts_red} en rojo · ${contractControl.summary.contracts_yellow} en amarillo` : 'Consultar contratos y avances.'}
            </span>
          </Link>

          <Link href="/dashboard/legal/contratistas-documentos" className={shortcutClass}>
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><FolderCheck aria-hidden="true" className="h-4 w-4 shrink-0" />Proveedores<ArrowRight aria-hidden="true" className="ml-auto h-4 w-4 shrink-0" /></span>
            <span className="mt-3 block text-sm font-semibold">
              {coverageError ? 'Cumplimiento no disponible' : coverage ? (coverage.summary.in_review === 1 ? '1 carpeta en revisión' : `${coverage.summary.in_review} carpetas en revisión`) : 'Revisando cumplimiento…'}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
              {!coverageError && coverage ? (coverage.summary.without_folder === 1 ? '1 proveedor sin carpeta del mes' : `${coverage.summary.without_folder} proveedores sin carpeta del mes`) : 'Abrir bandeja de documentos.'}
            </span>
          </Link>

          <Link href="/dashboard/legal/pagos-facturas" className={shortcutClass}>
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground"><BellRing aria-hidden="true" className="h-4 w-4 shrink-0" />Pagos<ArrowRight aria-hidden="true" className="ml-auto h-4 w-4 shrink-0" /></span>
            <span className="mt-3 block text-sm font-semibold">
              {notificationError ? 'Confirmaciones no disponibles' : legalNotifications ? (legalNotifications.summary.unread === 1 ? '1 confirmación nueva' : `${legalNotifications.summary.unread} confirmaciones nuevas`) : 'Revisando pagos…'}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">Transferencias registradas por Finanzas.</span>
          </Link>
        </div>
      </section>

      <section aria-labelledby="legal-evidence" className="space-y-2">
        <h2 id="legal-evidence" className="text-sm font-semibold">Proyectos y antecedentes</h2>
        <CanonicalWorkbookReview />
        <SharedProjectPortfolio legalReview />
      </section>

      <details className="group rounded-lg bg-muted/30">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-4 py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Herramientas y áreas de soporte <ChevronDown aria-hidden="true" className="h-4 w-4 group-open:rotate-180" />
        </summary>
        <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['/dashboard/legal/laudus','Evidencia financiera'],
            ['/dashboard/legal/control-contractual','Control contractual'],
            ['/dashboard/legal/documentos','Archivo Legal'],
            ['/dashboard/legal/casos','Casos'],
            ['/dashboard/legal/compliance-360','Cumplimiento'],
            ['/dashboard/legal/sernageomin','Obligaciones'],
            ['/dashboard/legal/propiedad-minera','Propiedad minera'],
            ['/dashboard/legal/permisos-licencias','Permisos'],
          ].map(([href,label]) => <Link key={href} href={href} className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{label}</Link>)}
        </div>
      </details>

    </div>
  );
}
