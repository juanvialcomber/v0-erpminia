'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { ArrowLeft, FileSpreadsheet, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RPR_CASE_CODE, rprInternalRequests, type RprInternalRequest, type RprLaudusTrace, type RprWorkbookExcerpt } from '@/lib/legal/rpr-contract-dossier.mjs';
import type { RprRetentionIndication } from '@/lib/legal/rpr-retention-indication.mjs';
import type { WorkbookCase } from '@/lib/project-control/canonical-workbook-review.mjs';

type Dossier = {
  readOnly: true;
  area: 'legal';
  caseCode: typeof RPR_CASE_CODE;
  source: { name: string; cutoff: string | null } | null;
  dossier: WorkbookCase | null;
  trace: RprLaudusTrace;
  excerpt: RprWorkbookExcerpt | null;
  retentionIndication?: RprRetentionIndication;
};

async function loadDossier(url: string): Promise<Dossier> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.area !== 'legal' || payload?.readOnly !== true || payload?.caseCode !== RPR_CASE_CODE) {
    throw new Error(payload?.error || 'No se pudo verificar el expediente.');
  }
  return payload as Dossier;
}

const handoffs = [
  { area: 'Legal', action: 'Localizar la cláusula o anexo que respalda el anticipo y la retención; registrar la referencia exacta del documento firmado en el flujo existente.' },
  { area: 'Ingeniería', action: 'Verificar si existe un acta de conformidad del servicio de la torre de ciclones. Un anticipo no demuestra avance físico ni recepción.' },
  { area: 'Compras y Finanzas', action: 'Compras verifica la OC y el respaldo del servicio. Finanzas coteja el saldo, la eventual retención y la evidencia bancaria en Conciliación.' },
] as const;

function InternalDrafts({ requests }: { requests: RprInternalRequest[] }) {
  const [id,setId]=useState<RprInternalRequest['id'] | null>(null);
  const draft=requests.find((request)=>request.id===id) ?? requests[0];
  if (!draft) return null;
  return <details className="mt-3 rounded-md bg-background/45 p-3">
    <summary className="cursor-pointer rounded-sm text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">Preparar solicitudes internas</summary>
    <label className="mt-2 block space-y-1 text-sm font-medium">
      <span>Qué respaldo solicitar</span>
      <select value={draft.id} onChange={event=>{
        const selected=requests.find(request=>request.id===event.target.value);
        if(selected)setId(selected.id);
      }} className="block min-h-10 w-full rounded-md border bg-background px-2 text-sm sm:max-w-sm">
        {requests.map(request=><option key={request.id} value={request.id}>{request.label}</option>)}
      </select>
    </label>
    <p className="mt-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">Respaldo esperado:</span> {draft.evidence}</p>
    <CopyableDraft key={draft.id} text={draft.text}/>
  </details>;
}

function CopyableDraft({ text }: { text: string }) {
  const [status,setStatus]=useState<'idle'|'copied'|'manual'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('manual');
    }
  }
  return <>
    <p className="mt-2 text-xs text-muted-foreground">Borrador interno para revisar y copiar. MOTIL no envía el mensaje.</p>
    <textarea readOnly value={text} aria-label="Borrador de solicitud interna" rows={7}
      className="mt-2 w-full resize-y rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>Copiar borrador</Button>
      <p role="status" className="text-xs text-muted-foreground">{status==='copied'?'Borrador copiado.':status==='manual'?'Selecciona el texto del borrador y cópialo manualmente.':''}</p>
    </div>
  </>;
}

const RETENTION_COPY: Record<RprRetentionIndication,string> = {
  matches: 'Coincide numéricamente con el saldo parcial de Laudus si la celda C83 está expresada en pesos chilenos y se redondea al peso.',
  differs: 'No coincide con el saldo parcial de Laudus bajo el supuesto de que C83 está expresada en pesos chilenos.',
  unavailable: 'No hay una comparación verificable para esta factura y su saldo parcial en pesos chilenos.',
};

const percentText=(value:number)=>new Intl.NumberFormat('es-CL',{maximumFractionDigits:2}).format(value)+'%';

export default function RprLegalDossier() {
  const { data, error, mutate } = useSWR<Dossier>(
    '/api/project-control/canonical-workbook-review?case=RPR_F55', loadDossier,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  const requests = rprInternalRequests(data?.trace, Boolean(data?.excerpt));

  return (
    <div className="space-y-5">
      <Link href="/dashboard/legal#excel-contratos" className="inline-flex min-h-10 items-center gap-2 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft className="size-4" aria-hidden="true" /> Volver a casos del Excel
      </Link>
      {error ? (
        <div role="alert" className="rounded-lg bg-muted/40 p-4 text-sm">
          <p>{error.message}</p>
          <Button size="sm" variant="outline" type="button" className="mt-3" onClick={() => void mutate()}>Reintentar</Button>
        </div>
      ) : !data ? (
        <p role="status" className="rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">Verificando las fuentes del expediente…</p>
      ) : (
        <>
          <header className="rounded-xl bg-muted/40 p-5 sm:p-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Legal · Expediente de consulta</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">RPR · Factura 55</h1>
            <p className="mt-1 break-words text-sm text-muted-foreground">{data.dossier?.label ?? 'RPR · Trazabilidad de Laudus'}</p>
          </header>
          <section aria-labelledby="rpr-next" className="rounded-lg bg-amber-500/10 p-4">
            <h2 id="rpr-next" className="text-sm font-semibold">Siguiente acción de Legal</h2>
            <p className="mt-1 text-sm leading-relaxed">{data.excerpt ? 'Localizar la cláusula de anticipo y retención.' : 'Verificar primero la fuente contractual antes de solicitar la cláusula.'} Esta ficha no presenta un acta de conformidad ni vincula un contrato o proyecto aprobado. La referencia de Excel no los reemplaza.</p>
            {requests.length ? <InternalDrafts requests={requests} /> : null}
          </section>
          <section aria-labelledby="rpr-sources" className="space-y-2">
            <h2 id="rpr-sources" className="text-sm font-semibold">Qué respalda cada fuente</h2>
            <div className="grid gap-2 md:grid-cols-2">
              <article className="min-w-0 space-y-2 rounded-lg bg-muted/40 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><FileSpreadsheet className="size-4" aria-hidden="true" /> Excel contractual</h3>
                {data.source && data.dossier ? <>
                <p className="break-words text-xs text-muted-foreground">{data.source.name}</p>
                <p className="break-words text-xs text-muted-foreground">{data.dossier.sheet} · {data.dossier.reference}</p>
                <p className="text-sm leading-relaxed">{data.dossier.finding}</p>
                <p className="text-xs text-muted-foreground">{data.source.cutoff ? `Corte registrado: ${data.source.cutoff}` : 'Corte oficial por confirmar'}</p>
                <details className="rounded-md bg-background/45 p-3">
                  <summary className="cursor-pointer rounded-sm text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">Ver celdas de respaldo</summary>
                  {data.excerpt ? <>
                    <dl className="mt-2 space-y-1.5 text-xs">
                      <div><dt className="inline font-semibold">B71 · Alcance: </dt><dd className="inline">{data.excerpt.scope}</dd></div>
                      <div><dt className="inline font-semibold">F80 · Anticipo informado: </dt><dd className="inline">{percentText(data.excerpt.advancePercent)}</dd></div>
                      <div><dt className="inline font-semibold">A83 · Factura: </dt><dd className="inline">{data.excerpt.invoice}</dd></div>
                      <div><dt className="inline font-semibold">C83 · Retención usada en la fórmula: </dt><dd className="inline">{percentText(data.excerpt.retentionPercent)}</dd></div>
                    </dl>
                    <p className="mt-2 text-xs text-muted-foreground">Lectura del Excel sin recalcular. Los porcentajes no sustituyen la cláusula firmada ni el respaldo del pago.</p>
                  </> : <p className="mt-2 text-xs text-muted-foreground">No se pudieron verificar las celdas exactas de esta ficha.</p>}
                </details>
                </> : <div role="status">
                  <p className="text-sm">No se pudo verificar la integridad del Excel. No se muestran celdas, porcentajes ni conclusiones de esa fuente.</p>
                  <Button size="sm" variant="outline" type="button" className="mt-2" onClick={() => void mutate()}>Reintentar fuente</Button>
                </div>}
              </article>
              <article className="min-w-0 space-y-2 rounded-lg bg-muted/40 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><Link2 className="size-4" aria-hidden="true" /> Trazabilidad en Laudus</h3>
                {data.trace.state === 'linked' ? (
                  <>
                    <p className="text-sm">Factura {data.trace.folio} (ID interno {data.trace.invoiceId}) · OC interna {data.trace.orderId}.</p>
                    <p className="text-xs text-muted-foreground">{data.trace.originCount} {data.trace.originCount === 1 ? 'vínculo de origen coincide' : 'vínculos de origen coinciden'} con esa OC.</p>
                  </>
                ) : <p className="text-sm" role="status">{data.trace.state === 'unavailable'
                  ? 'La consulta de Laudus no está disponible.'
                  : 'El vínculo exacto entre la factura y la OC no se pudo verificar.'}</p>}
                <p className="text-xs leading-relaxed text-muted-foreground">El vínculo no demuestra conformidad, imputación contable ni conciliación bancaria.</p>
              </article>
            </div>
          </section>
          <section aria-labelledby="rpr-retention" className="space-y-1.5 rounded-lg bg-muted/40 p-4">
            <h2 id="rpr-retention" className="text-sm font-semibold">Indicio de retención</h2>
            <p className="text-sm leading-relaxed">{RETENTION_COPY[data.retentionIndication ?? 'unavailable']}</p>
            <p className="text-xs leading-relaxed text-muted-foreground">Falta validar la moneda de la planilla y la cláusula firmada. La comparación no confirma la retención ni acredita un pago conciliado.</p>
          </section>
          <section aria-labelledby="rpr-owners" className="space-y-2">
            <h2 id="rpr-owners" className="text-sm font-semibold">Quién valida qué</h2>
            <dl className="grid gap-2 lg:grid-cols-3">
              {handoffs.map(({ area, action }) => <div key={area} className="rounded-lg bg-muted/40 p-4">
                <dt className="text-sm font-semibold">{area}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{action}</dd>
              </div>)}
            </dl>
          </section>
        </>
      )}
    </div>
  );
}
