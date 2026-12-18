'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ArrowLeft, FileSpreadsheet, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RPR_CASE_CODE, type RprLaudusTrace } from '@/lib/legal/rpr-contract-dossier.mjs';
import type { WorkbookCase } from '@/lib/project-control/canonical-workbook-review.mjs';

type Dossier = {
  readOnly: true;
  area: 'legal';
  source: { name: string; cutoff: string | null };
  dossier: WorkbookCase;
  trace: RprLaudusTrace;
};

async function loadDossier(url: string): Promise<Dossier> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.area !== 'legal' || payload?.readOnly !== true || payload?.dossier?.code !== RPR_CASE_CODE) {
    throw new Error(payload?.error || 'No se pudo verificar el expediente.');
  }
  return payload as Dossier;
}

const handoffs = [
  { area: 'Legal', action: 'Localizar la cláusula o anexo que respalda el anticipo y la retención; registrar la referencia exacta del documento firmado en el flujo existente.' },
  { area: 'Ingeniería', action: 'Verificar si existe un acta de conformidad del servicio de la torre de ciclones. Un anticipo no demuestra avance físico ni recepción.' },
  { area: 'Compras y Finanzas', action: 'Compras verifica la OC y el respaldo del servicio. Finanzas coteja el saldo, la eventual retención y la evidencia bancaria en Conciliación.' },
] as const;

export default function RprLegalDossier() {
  const { data, error, mutate } = useSWR<Dossier>(
    '/api/project-control/canonical-workbook-review?case=RPR_F55', loadDossier,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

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
            <p className="mt-1 break-words text-sm text-muted-foreground">{data.dossier.label}</p>
          </header>
          <section aria-labelledby="rpr-next" className="rounded-lg bg-amber-500/10 p-4">
            <h2 id="rpr-next" className="text-sm font-semibold">Siguiente acción de Legal</h2>
            <p className="mt-1 text-sm leading-relaxed">Localizar la cláusula de anticipo y retención. Esta ficha no presenta un acta de conformidad ni vincula un contrato o proyecto aprobado. La referencia de Excel no los reemplaza.</p>
          </section>
          <section aria-labelledby="rpr-sources" className="space-y-2">
            <h2 id="rpr-sources" className="text-sm font-semibold">Qué respalda cada fuente</h2>
            <div className="grid gap-2 md:grid-cols-2">
              <article className="min-w-0 space-y-2 rounded-lg bg-muted/40 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><FileSpreadsheet className="size-4" aria-hidden="true" /> Excel contractual</h3>
                <p className="break-words text-xs text-muted-foreground">{data.source.name}</p>
                <p className="break-words text-xs text-muted-foreground">{data.dossier.sheet} · {data.dossier.reference}</p>
                <p className="text-sm leading-relaxed">{data.dossier.finding}</p>
                <p className="text-xs text-muted-foreground">{data.source.cutoff ? `Corte registrado: ${data.source.cutoff}` : 'Corte oficial por confirmar'}</p>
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
