'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isLaudusOrderId, type LaudusTraceInvoice } from '@/lib/finance/laudus-order-trace.mjs';

type Result = {
  order: { id: string; number: string | null; supplier: string | null; issuedAt: string | null; total: string | null; currency: string | null; syncedAt: string | null; canonicalId: string | null };
  invoices: LaudusTraceInvoice[];
};
async function read(url: string): Promise<Result> {
  const result = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const body = await result.json().catch(() => null);
  if (!result.ok || !body) throw new Error(body?.error || 'No se pudo consultar la OC.');
  return body;
}

const formatMoney = (raw: string | null, currency: string | null) => {
  if (!raw || !/^-?\d{1,30}(?:\.\d{1,12})?$/.test(raw)) return 'Sin monto verificable';
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return 'Moneda sin verificar';
  const [whole, fraction] = raw.replace(/^-/, '').split('.');
  const decimal = fraction?.replace(/0+$/, '');
  return currency + ' ' + (raw.startsWith('-') ? '−' : '') + BigInt(whole).toLocaleString('es-CL') + (decimal ? ',' + decimal : '');
};
const dateLabel = (value: string | null) => {
  if (!value) return 'Sin fecha';
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00-03:00' : value);
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'America/Santiago' }).format(parsed) : 'Sin fecha';
};
const statusLabels: Record<string, string> = {
  partially_paid: 'Pago parcial en Laudus',
  paid: 'Pagada según Laudus',
  unpaid: 'Laudus informa pendiente de pago',
  credit_adjustment: 'Ajuste de crédito en Laudus',
};

export function LaudusOrderTrace() {
  const [input, setInput] = useState('');
  const [lookup, setLookup] = useState('');
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('laudusId');
    if (isLaudusOrderId(value)) { setInput(value); setLookup(value); }
  }, []);
  const { data, error, isLoading, mutate } = useSWR<Result>(
    lookup ? '/api/finance/laudus-order-trace?id=' + encodeURIComponent(lookup) : null,
    read, { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  return <section className="space-y-3 rounded-lg bg-card p-4" aria-label="Consulta de una OC Laudus">
    <header><h2 className="text-lg font-semibold">Consultar una OC Laudus</h2>
      <p className="mt-1 text-sm text-muted-foreground">Busca por ID interno Laudus, no por folio impreso. Verás las facturas vinculadas y los pagos informados por la fuente.</p></header>
    <form className="flex flex-wrap gap-2" onSubmit={event => {
      event.preventDefault();
      const value = input.trim();
      if (!isLaudusOrderId(value)) return;
      if (value === lookup) void mutate();
      else setLookup(value);
    }}>
      <Input aria-label="ID interno de la OC Laudus" inputMode="numeric" maxLength={24} className="min-w-0 flex-1 basis-48"
        value={input} onChange={event => { setInput(event.target.value); setLookup(''); }} placeholder="ID interno Laudus" />
      <Button type="submit" variant="outline" disabled={!isLaudusOrderId(input.trim())}>Buscar OC</Button>
    </form>
    {error ? <p role="alert" className="text-sm text-destructive">{error.message}</p> :
      isLoading ? <p role="status" className="text-sm text-muted-foreground">Revisando documentos vinculados…</p> :
      data && data.order.id === lookup ? <div className="space-y-3">
        <div className="space-y-1 rounded-md bg-muted/40 p-3 text-sm">
          <h3 className="break-words font-semibold">{data.order.number ? 'OC ' + data.order.number + ' · ' : ''}ID Laudus {data.order.id}{data.order.supplier ? ' · ' + data.order.supplier : ''}</h3>
          <p className="text-xs text-muted-foreground">Emitida: {dateLabel(data.order.issuedAt)} · Última sincronización: {dateLabel(data.order.syncedAt)}</p>
          <p>{data.order.total === null ? 'Laudus no informa el total de la OC.' : 'Total de la OC: ' + formatMoney(data.order.total, data.order.currency)}</p>
          <p>{data.order.canonicalId ? 'La fuente registra una referencia de OC canónica; no acredita recepción física.' : 'Sin vínculo canónico de OC registrado en Laudus.'}</p>
        </div>
        <p className="rounded-md bg-muted/40 p-3 text-sm font-medium">Recepción MOTIL no verificada en esta consulta. Contrasta con la orden operativa y la recepción de Bodega; una guía Laudus no sustituye ese respaldo.</p>
        {data.invoices.length ? <div className="space-y-2">
          <h3 className="text-sm font-semibold">Facturas con vínculo exacto a esta OC</h3>
          {data.invoices.map(invoice => <article key={invoice.id} className="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
            <div className="flex flex-wrap justify-between gap-1">
              <h4 className="font-medium">{invoice.number ? 'Factura ' + invoice.number : 'Factura sin folio verificado'} · ID Laudus {invoice.id}</h4>
              <span>{(invoice.paymentStatus && statusLabels[invoice.paymentStatus]) || 'Pago sin estado verificado'}</span>
            </div>
            <dl className="grid gap-2 sm:grid-cols-3">
              {[['Total factura',invoice.total],['Aplicado en Laudus',invoice.paid],['Saldo según Laudus',invoice.outstanding]].map(([label, raw]) => <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{formatMoney(raw, invoice.currency)}</dd>
              </div>)}
            </dl>
            <p className="text-xs text-muted-foreground">Último pago informado: {dateLabel(invoice.lastPaymentAt)}. Los importes corresponden a la factura completa, no al total de la OC ni a una conciliación bancaria.</p>
            <p className="break-words text-xs text-muted-foreground">{invoice.guides.length ? 'Guías identificadas en la factura: ' + invoice.guides.map(guide => guide.number || 'ID ' + guide.id).join(', ') : 'Sin guía identificada en la traza de la factura.'}</p>
            {(invoice.otherOrders > 0 || invoice.partialOrigin) && <p className="text-xs font-medium">La factura tiene otros orígenes o trazas sin resolver. No atribuyas el total a esta OC.</p>}
          </article>)}
        </div> : <p className="text-sm text-muted-foreground">No hay facturas con vínculo exacto en la evidencia sincronizada. Esto no demuestra que no existan facturas.</p>}
      </div> : null}
  </section>;
}
