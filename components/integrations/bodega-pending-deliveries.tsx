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
  deliveredAt: string;
};
type Payload = { rows: Delivery[]; total: number; page: number };

async function fetchPending(url: string): Promise<Payload | null> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (response.status === 403) return null;
  if (!response.ok) throw new Error('Entregas pendientes no disponibles');
  return response.json();
}

const displayedQuantity = (text: string) => text.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '').replace('.', ',');
const deliveryDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeZone: 'America/Santiago' });

export function BodegaPendingDeliveries({ productId }: { productId?: string }) {
  const [page, setPage] = useState(0);
  const params = new URLSearchParams({ mode: 'pending_reconciliation', page: String(page) });
  if (productId) params.set('productId', productId);
  const { data, error, mutate } = useSWR('/api/bodega/vales?' + params, fetchPending, { shouldRetryOnError: false });
  if (!error && !data) return null;
  return <section className="space-y-2 rounded-md bg-muted/35 p-3 text-sm" aria-label="Entregas físicas pendientes">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">Entregas físicas pendientes · Bodega Central</h3>
      {data && <span className="text-xs text-muted-foreground">{data.total === 1 ? '1 entrega' : `${data.total} entregas`}</span>}
    </div>
    {error ? <div className="flex flex-wrap items-center gap-2">
      <p className="text-xs text-muted-foreground">No pudimos verificar las entregas. No significa que no haya pendientes.</p>
      <Button variant="outline" size="sm" onClick={() => void mutate()}>Reintentar</Button>
    </div> : data?.total === 0 ?
      <p className="text-xs text-muted-foreground">{productId ? 'Sin entregas pendientes para este material.' : 'Sin entregas pendientes en Bodega Central.'}</p>
      : data && <>
        <p className="text-xs text-muted-foreground">El material ya se entregó. Registra lo que queda físicamente hoy; no vuelvas a descontar estas entregas del conteo.</p>
        <ul className="space-y-2">
          {data.rows.map(delivery => {
            const countHref = delivery.canCount ? materialCountHref(delivery.productId) : null;
            return <li key={delivery.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md bg-background p-2">
              <div className="min-w-0">
                <p className="break-words font-medium">{delivery.productName ?? delivery.sku ?? 'Material sin ficha disponible'}</p>
                <p className="text-xs text-muted-foreground">{delivery.sku ? delivery.sku + ' · ' : ''}{displayedQuantity(delivery.quantity)} {delivery.unit} · {deliveryDate.format(new Date(delivery.deliveredAt))}</p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {delivery.folio && <Link className="font-medium text-primary underline" prefetch={false} href={'/dashboard/bodega/vales?folio=' + delivery.folio}>Vale VC-{delivery.folio}</Link>}
                {!productId && countHref && <Link className="font-medium text-primary underline" prefetch={false} href={countHref}>Contar material</Link>}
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
