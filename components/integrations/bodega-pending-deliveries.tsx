'use client';

import { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { PENDING_DELIVERY_PAGE_SIZE } from '@/lib/bodega/pending-deliveries.mjs';
import { materialCountHref } from '@/lib/bodega/material-review-workspace.mjs';

type Delivery = {
  id: string;
  productId: string;
  folio: string | null;
  sku: string | null;
  productName: string | null;
  canCount: boolean;
  quantity: string;
  unit: string;
  recordedAt?: string;
  deliveredAt?: string; // Compatibility while the earlier API version is still serving.
  opening?: {
    timing: 'unverified' | 'no_opening' | 'unclear' | 'before_count' | 'between' | 'after_opening';
    countRegisteredAt: string | null;
    publishedAt: string | null;
  };
};
type Payload = { rows: Delivery[]; total: number; page: number };

async function fetchPending(url: string): Promise<Payload | null> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (response.status === 403) return null;
  if (!response.ok) throw new Error('Entregas pendientes no disponibles');
  return response.json();
}

const displayedQuantity = (text: string) => text.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '').replace('.', ',');
const deliveryDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' });
const dateLabel = (value: string | null) => value && Number.isFinite(Date.parse(value))
  ? deliveryDate.format(new Date(value)) : 'Sin fecha verificable';
const openingLabels: Record<NonNullable<Delivery['opening']>['timing'], string> = {
  no_opening: 'Sin apertura publicada. Registra lo que queda físicamente hoy.',
  before_count: 'El vale se registró antes del conteo. Verifica si el conteo ya reflejaba la entrega antes de descontar nada.',
  between: 'El vale se registró entre el conteo y la apertura. Revisa qué pasó antes de ajustar.',
  after_opening: 'El vale se registró después de la apertura. Revisa cuándo salió el material.',
  unclear: 'Apertura publicada; no hay fechas suficientes para ordenar el vale y el conteo.',
  unverified: 'No pudimos verificar la apertura. Que no aparezca aquí no significa que no exista.',
};

export function BodegaPendingDeliveries({ productId }: { productId?: string }) {
  const [page, setPage] = useState(0);
  const params = new URLSearchParams({ mode: 'pending_reconciliation', page: String(page) });
  if (productId) params.set('productId', productId);
  const { data, error, mutate, isLoading } = useSWR('/api/bodega/vales?' + params, fetchPending, { shouldRetryOnError: false });
  if (!error && !data) {
    if (!productId) return null;
    return <p className="text-xs text-muted-foreground" role="status">
      {isLoading ? 'Consultando vales del material…' : 'Sin acceso para verificar los vales de este material.'}
    </p>;
  }
  const title = productId ? 'Entregas pendientes de este material' : 'Entregas físicas pendientes · Bodega Central';
  return <section className="space-y-2 rounded-md bg-muted/35 p-3 text-sm" aria-label={title}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {data && <span className="text-xs text-muted-foreground">{data.total === 1 ? '1 entrega' : `${data.total} entregas`}</span>}
    </div>
    {error ? <div className="flex flex-wrap items-center gap-2">
      <p className="text-xs text-muted-foreground">No pudimos verificar las entregas. No significa que no haya pendientes.</p>
      <Button variant="outline" size="sm" onClick={() => void mutate()}>Reintentar</Button>
    </div> : data?.total === 0 ?
      <p className="text-xs text-muted-foreground">{productId ? 'Sin entregas pendientes para este material.' : 'Sin entregas pendientes en Bodega Central.'}</p>
      : data && <>
        <p className="text-xs text-muted-foreground">El material ya se entregó. Las fechas indican cuándo se registró cada hecho, no cuándo salió físicamente. Esta vista no ajusta el stock.</p>
        <ul className="space-y-2">
          {data.rows.map(delivery => {
            const timing = delivery.opening?.timing ?? 'unverified';
            const countHref = delivery.canCount ? materialCountHref(delivery.productId) : null;
            return <li key={delivery.id} className="min-w-0 space-y-2 rounded-md bg-background p-3">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
               <div className="min-w-0">
                <p className="break-words font-medium">{delivery.productName ?? delivery.sku ?? 'Material sin ficha disponible'}</p>
                <p className="text-xs text-muted-foreground">{delivery.sku ? delivery.sku + ' · ' : ''}{displayedQuantity(delivery.quantity)} {delivery.unit} · Vale registrado: {dateLabel(delivery.recordedAt ?? delivery.deliveredAt ?? null)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {delivery.folio && <Link className="font-medium text-primary underline" prefetch={false} href={'/dashboard/bodega/vales?folio=' + delivery.folio}>Vale VC-{delivery.folio}</Link>}
                {!productId && countHref && <Link className="font-medium text-primary underline" prefetch={false} href={countHref}>{timing === 'no_opening' ? 'Contar material' : 'Ver conteos del material'}</Link>}
               </div>
              </div>
              <div className="space-y-1 rounded-md bg-muted/35 p-2 text-xs">
                {delivery.opening?.publishedAt && <p className="text-muted-foreground">
                  Conteo registrado: {dateLabel(delivery.opening.countRegisteredAt)} · Apertura publicada: {dateLabel(delivery.opening.publishedAt)}
                </p>}
                <p className="font-medium">{openingLabels[timing]}</p>
              </div>
            </li>;
          })}
        </ul>
        {(page > 0 || data.total > data.rows.length) && <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Anterior</Button>
          <span className="text-xs text-muted-foreground">Página {page + 1}</span>
          <Button variant="outline" size="sm" disabled={(page + 1) * PENDING_DELIVERY_PAGE_SIZE >= data.total} onClick={() => setPage(value => value + 1)}>Siguiente</Button>
        </div>}
      </>}
  </section>;
}
