'use client';

import { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';

type Item = {
  key: string;
  receiptNumber: string;
  receivedAt: string | null;
  sku: string | null;
  productName: string | null;
  unit: string | null;
  acceptedQuantity: string | null;
  acceptedLineCount: number;
  recommendedReference: string;
  inPilotStock: boolean;
  openingCountedAt: string | null;
  openingOpenedAt: string | null;
  openingCountedQuantity: string | null;
  bookReferenceQuantity: string | null;
  bookReferenceLineCount: number;
  bookReceiptIdLineCount: number;
  status: string;
  action: string;
};
type Payload = {
  summary: {
    totalGroups: number;
    pendingOperationalCount: number;
    recordedExactCount: number;
    mismatchCount: number;
    reviewCount: number;
    testCount: number;
  };
  items: Item[];
  matchingMeaning: string;
};

const fetcher = async (url: string): Promise<Payload> => {
  const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.error || 'No se pudo cargar la trazabilidad hacia el libro MOTIL.');
  return body;
};

const labels: Record<string, string> = {
  needs_count_and_opening: 'Sin apertura en piloto: conteo + apertura',
  pending_receipt_opened_product: 'Abierto después del conteo: falta ingreso por referencia',
  likely_in_opening_count: 'Conteo de apertura posterior a la recepción: verificar inclusión',
  opening_coverage_unverified: 'No se puede verificar fecha del conteo de apertura',
  recorded_exact_reference: 'Coincidencia exacta por referencia',
  reference_quantity_mismatch: 'Referencia en libro difiere de aceptado',
  product_not_valid_for_count: 'Producto no apto para conteo: revisar ficha',
  review_source: 'Cantidad origen no verificable',
  test_or_uat: 'Prueba / UAT o fuente de test',
};

const filters = [
  { key: 'pending', label: 'Pendientes operativos' },
  { key: 'all', label: 'Todos' },
  { key: 'recorded', label: 'Con referencia coincidente' },
  { key: 'attention', label: 'Diferencias y revisión' },
  { key: 'test', label: 'Pruebas / UAT' },
];

function matchesFilter(item: Item, filter: string) {
  if (filter === 'all') return true;
  if (filter === 'pending') return item.status === 'needs_count_and_opening' || item.status === 'pending_receipt_opened_product';
  if (filter === 'recorded') return item.status === 'recorded_exact_reference';
  if (filter === 'attention') return ['reference_quantity_mismatch', 'review_source', 'product_not_valid_for_count', 'likely_in_opening_count', 'opening_coverage_unverified'].includes(item.status);
  if (filter === 'test') return item.status === 'test_or_uat';
  return true;
}

function fmtAmount(value: string | null, unit: string | null) {
  if (value === null) return '—';
  return new Intl.NumberFormat('es-CL', { maximumFractionDigits: 6 }).format(Number(value)) + (unit ? ` ${unit}` : '');
}
const fmtDate = (v: string | null) => v ? new Date(v).toLocaleString('es-CL', { timeZone: 'America/Santiago' }) : 'Sin fecha';

export function ProcurementReceiptMotilTrace() {
  const { data, error, isLoading, mutate } = useSWR('/api/bodega/receipt-motil-trace', fetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
  const [filter, setFilter] = useState('pending');
  const [q, setQ] = useState('');

  const visible = (data?.items || []).filter((item) => {
    if (!matchesFilter(item, filter)) return false;
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return `${item.receiptNumber} ${item.sku || ''} ${item.productName || ''}`.toLowerCase().includes(needle);
  });

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4" aria-label="Correspondencia entre recepciones operativas y libro MOTIL">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Correspondencia Compras → libro MOTIL (Central 002)</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Trazabilidad read-only de líneas aceptadas en recepciones operativas frente a movimientos <code>receipt</code> posteados en el libro MOTIL.
            La recepción manual vigente guarda la referencia exacta en <code>request_payload.reference</code> (y al final de <code>reason</code> tras «·», con <code>reference_doc=&quot;motil_manual_receipt&quot;</code>): el cruce compara ese texto exacto con el número de recepción y, para ingresos automáticos de Compras (<code>operational_receipt</code>), por el vínculo directo <code>reference_id</code> = UUID de la recepción.
          </p>
        </div>
        {data ? <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{data.summary.pendingOperationalCount} pendientes operativos</span> : null}
      </div>

      {isLoading ? <p role="status" className="text-xs text-muted-foreground">Verificando trazabilidad con el libro MOTIL…</p> : null}
      {error ? (
        <div role="alert" className="space-y-2 rounded-md bg-amber-50 p-3 text-xs text-amber-950">
          <p>{error.message} No asumas que no hay diferencias.</p>
          <button type="button" onClick={() => void mutate()} className="rounded border bg-background px-2 py-1 font-medium">Reintentar</button>
        </div>
      ) : null}

      {data ? <>
        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          <span>Grupos Compras: <strong className="text-foreground">{data.summary.totalGroups}</strong></span>
          <span>Pendientes operativos: <strong className="text-foreground">{data.summary.pendingOperationalCount}</strong></span>
          <span>Referencia coincidente: <strong className="text-emerald-700">{data.summary.recordedExactCount}</strong></span>
          <span>Con diferencia: <strong className="text-amber-700">{data.summary.mismatchCount}</strong></span>
          <span>Por verificar inclusión/revisión: <strong className="text-foreground">{data.summary.reviewCount}</strong></span>
          <span>Pruebas/UAT excluidas del pendiente: <strong className="text-foreground">{data.summary.testCount}</strong></span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {filters.map((f) => (
              <button key={f.key} type="button" onClick={() => setFilter(f.key)}
                className={`rounded-md px-2 py-1 text-xs ${filter === f.key ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                {f.label}
              </button>
            ))}
          </div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="N° recepción o material"
            aria-label="Filtrar trazabilidad por recepción o material" className="rounded-md border bg-background px-2 py-1 text-xs" />
        </div>

        {!visible.length ? <p className="text-xs text-muted-foreground">No hay registros en esta selección.</p> : (
          <ul className="space-y-3">
            {visible.map((item) => (
              <li key={item.key} className="space-y-2 rounded-md border bg-background p-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{item.sku || 'Sin código'} · {item.productName || 'Producto sin ficha'}</p>
                    <p className="text-muted-foreground">Recepción {item.receiptNumber} · {fmtDate(item.receivedAt)} · Aceptado: {fmtAmount(item.acceptedQuantity, item.unit)}</p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 font-medium ${item.status === 'recorded_exact_reference' ? 'bg-emerald-100 text-emerald-800' : item.status === 'test_or_uat' ? 'bg-muted text-muted-foreground' : 'bg-amber-100 text-amber-900'}`}>
                    {labels[item.status] || item.status}
                  </span>
                </div>

                {item.action === 'count_and_open' ? (
                  <div className="space-y-1 text-muted-foreground">
                    <p>Este material todavía no está abierto en el piloto (no aparece en el selector de recepción de Movimientos).</p>
                    <p className="text-amber-800">Registra conteo físico incluyendo lo recibido y luego apertura oficial. <strong>No registres además una recepción manual encima del conteo</strong> (sumaría dos veces). Este cruce informativo no cierra el comprobante de Compras.</p>
                    <div className="flex gap-3 pt-1">
                      <Link className="text-primary underline" prefetch={false} href="/dashboard/bodega/conteo-motil">Contar material</Link>
                      <Link className="text-primary underline" prefetch={false} href="/dashboard/bodega/movimientos">Abrir en movimientos</Link>
                    </div>
                  </div>
                ) : null}
                {item.action === 'receipt_in_movements' ? (
                  <div className="space-y-1 text-muted-foreground">
                    <p>El material fue abierto en el piloto en una fecha anterior a esta recepción y no se hallaron líneas posteadas con referencia exacta. Al registrar recepción en Movimientos escribe en <strong>Documento o referencia</strong> exactamente <code>{item.recommendedReference}</code> (sin guía alternativa en ese campo) y cantidad <strong>{fmtAmount(item.acceptedQuantity, item.unit)}</strong> tras verificar físicamente que aún no ingresó.</p>
                    <Link className="inline-block text-primary underline" prefetch={false} href="/dashboard/bodega/movimientos">Ir a registrar recepción</Link>
                  </div>
                ) : null}
                {item.action === 'review_opening' ? (
                  <div className="space-y-1 text-muted-foreground">
                    {item.status === 'likely_in_opening_count' ? (
                      <p>El conteo de apertura del piloto se registró el <strong>{fmtDate(item.openingCountedAt || item.openingOpenedAt)}</strong> (cantidad contada: <strong>{fmtAmount(item.openingCountedQuantity, item.unit)}</strong>), después o al mismo tiempo que la confirmación de esta recepción ({fmtDate(item.receivedAt)}). Es probable que estas unidades ya estén dentro del saldo inicial contado: <strong>no registres otra recepción sin verificar primero</strong>. Solo ingrésala en Movimientos si confirmas en el detalle del conteo que ese material no quedó incluido.</p>
                    ) : (
                      <p>No fue posible comparar con certeza la fecha del conteo de apertura con la fecha de recepción. Antes de registrar cualquier ingreso manual, revisa el conteo que abrió el saldo en el piloto para confirmar que estas unidades no estaban incluidas.</p>
                    )}
                    <Link className="inline-block text-primary underline" prefetch={false} href="/dashboard/bodega/movimientos">Consultar libro de movimientos</Link>
                  </div>
                ) : null}
                {item.status === 'recorded_exact_reference' ? (
                  <p className="text-emerald-800">Hay {item.bookReferenceLineCount} movimiento(s) posteado(s) con referencia exacta{item.bookReceiptIdLineCount ? ` (de las cuales ${item.bookReceiptIdLineCount} por vínculo ID reference_id)` : ''} cuyo total ({fmtAmount(item.bookReferenceQuantity, item.unit)}) coincide con lo aceptado. No repitas el ingreso. La coincidencia es por texto de referencia; confirma en el libro ante dudas.</p>
                ) : null}
                {item.status === 'reference_quantity_mismatch' ? (
                  <p className="text-amber-900">Con referencia exacta aparecen {item.bookReferenceLineCount} movimiento(s) por {fmtAmount(item.bookReferenceQuantity, item.unit)}, distinto de lo aceptado. Revisa el historial del libro antes de hacer cualquier ajuste; no registres la diferencia a ciegas.</p>
                ) : null}
                {item.status === 'test_or_uat' ? (
                  <p className="text-muted-foreground">Origen marcado como prueba/UAT. Se muestra separado de la operación real y no recomienda movimientos en stock productivo.</p>
                ) : null}
                {item.action === 'review' && item.status !== 'reference_quantity_mismatch' ? (
                  <p className="text-amber-900">Revisa la ficha del producto o la cantidad de origen en Compras antes de abrir o registrar stock.</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </> : null}
    </section>
  );
}
