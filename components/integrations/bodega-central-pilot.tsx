'use client';

import { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BodegaPendingDeliveries } from '@/components/integrations/bodega-pending-deliveries';
import { compareCentralPilot, type CentralPilotEvidence, type CentralPilotProduct } from '@/lib/bodega/central-pilot-review.mjs';

type Results = { results: CentralPilotProduct[]; hasMore: boolean };
const endpoint = '/api/bodega/central-pilot';
const noRetry = { shouldRetryOnError: false, revalidateOnFocus: true };
async function read<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error || 'No se pudo consultar el material.');
  return payload;
}

const dates = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' });
function dateLabel(value: string | null | undefined) {
  return value && Number.isFinite(Date.parse(value)) ? dates.format(new Date(value)) : 'Sin fecha verificable';
}
function amount(value: string | null | undefined, unit: string | null | undefined) {
  return value == null ? 'Sin cantidad' : value.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '').replace('.', ',') + (unit ? ' ' + unit : '');
}
const steps = {
  unavailable: 'No uses esta lectura para decidir: no pudimos consultar toda la evidencia. Actualiza y vuelve a revisar.',
  count: 'Registra el conteo físico antes de decidir una apertura.',
  recount: 'Hay un reconteo solicitado. Verifica de nuevo el material y su unidad.',
  opening: 'Hay un conteo y aún no hay saldo inicial. Revisa ese conteo en el libro de movimientos antes de publicar la apertura.',
  new_count: 'El último conteo no es el de la apertura. Consulta los movimientos antes de atribuir la diferencia.',
  check_records: 'La apertura, el conteo y el saldo del piloto no tienen un respaldo consistente. Revisa el libro antes de decidir.',
  ledger: 'La apertura está respaldada por el conteo. El saldo actual puede incluir movimientos posteriores; no equivale a un nuevo conteo.',
};
const comparisons = {
  equal: 'Laudus y el conteo coinciden en cantidad. Los cortes pueden ser distintos.',
  different: 'Laudus y el conteo difieren en cantidad. Revisa fechas, movimientos y vales antes de ajustar.',
  unit_mismatch: 'Las unidades difieren. No se calcula una diferencia ni se convierte la cantidad.',
  unknown: 'Sin base comparable entre Laudus y el conteo físico.',
};

function Evidence({ data, refresh }: { data: CentralPilotEvidence; refresh: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [activationError, setActivationError] = useState('');
  async function select() {
    if (busy || !data.opening?.countId) return;
    setBusy(true);
    setActivationError('');
    try {
      const result = await fetch(endpoint + '/activar-vale', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: data.product.id, countId: data.opening.countId, confirmed: true }),
      });
      const payload = await result.json().catch(() => null);
      if (!result.ok || payload?.selected !== true) throw new Error(payload?.error || 'No se confirmó la activación.');
      await refresh();
    } catch (error) {
      setActivationError(error instanceof Error ? error.message : 'No se pudo comprobar la activación. Actualiza la evidencia.');
    } finally { setBusy(false); }
  }
  const { product, laudus, physical, opening, motil, unavailable } = data;
  const review = compareCentralPilot(data);
  const native = data.nativeVoucher;
  const readyForSelection = native?.canSelect === true && !!opening?.countId &&
    physical?.id === opening.countId && physical.decision === 'approved_for_opening' &&
    !!motil && motil.countId === opening.countId && !unavailable.includes('opening') && !unavailable.includes('motil');
  const tiles = [
    { label: 'Laudus', key: 'laudus', quantity: review.hasLaudusPosition && laudus?.state === 'matched' ? amount(laudus.amount, laudus.unit) : 'Sin posición verificable', detail: laudus?.cutoff ? 'Corte: ' + dateLabel(laudus.cutoff) : 'Referencia externa, no saldo inicial' },
    { label: 'Último conteo físico', key: 'physical', quantity: physical ? amount(physical.amount, physical.unit) : 'Sin conteo', detail: physical ? dateLabel(physical.at) + ' · ' + (physical.decision === 'approved_for_opening' ? 'Confirmado para apertura' : physical.decision === 'recount_required' ? 'Requiere reconteo' : 'Sin confirmar') : 'El cero de Laudus no reemplaza el conteo' },
    { label: 'Apertura publicada', key: 'opening', quantity: opening ? amount(opening.amount, opening.unit) : 'Sin apertura', detail: opening ? dateLabel(opening.at) : 'No se publica desde esta pantalla' },
    { label: 'Saldo actual en MOTIL', key: 'motil', quantity: motil ? amount(motil.amount, motil.unit) : 'Sin saldo del piloto', detail: 'Existencia registrada, no disponibilidad para vales' },
  ];

  const openingHref = review.step === 'opening' && physical ? '/dashboard/bodega/movimientos?countId=' + encodeURIComponent(physical.id) : '/dashboard/bodega/movimientos';
  return <div className="space-y-3" aria-label="Evidencia de Bodega Central">
    <h3 className="break-words text-sm font-medium">{product.code} · {product.name}</h3>
    <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map(tile => <div className="min-w-0 rounded-md bg-muted/40 p-3" key={tile.key}>
        <dt className="text-xs text-muted-foreground">{tile.label}</dt>
        <dd className="mt-1 break-words text-sm font-semibold tabular-nums">{unavailable.includes(tile.key) ? 'No disponible' : tile.quantity}</dd>
        {!unavailable.includes(tile.key) && <dd className="mt-1 text-xs text-muted-foreground">{tile.detail}</dd>}
      </div>)}
    </dl>
    <div className="space-y-1 rounded-md bg-muted/40 p-3 text-sm">
      <p className="font-medium">{steps[review.step]}</p>
      <p className="text-xs text-muted-foreground">{comparisons[review.numbers]}</p>
      {native?.state === 'active' ? <p>Vale con saldo MOTIL activo para este material. Laudus queda como referencia y no condiciona el descuento.</p> :
        native?.state === 'blocked' ? <p role="alert">Descuento bloqueado: revisa el libro MOTIL y las entregas pendientes.</p> :
        native?.state === 'another_selected' ? <p>El piloto de descuento tiene otro material activo.</p> :
        data.voucherSourceState !== 'aligned' && <p className="text-xs text-muted-foreground">Sin saldo habilitado para este piloto. No des por hecho que la entrega descontará stock.</p>}
    </div>
    <div className="flex flex-wrap gap-2">
      <Button asChild variant="outline" size="sm"><Link prefetch={false} href={'/dashboard/bodega/conteo-motil?productId=' + encodeURIComponent(product.id)}>{review.step === 'count' || review.step === 'recount' ? 'Ir al conteo físico' : 'Ver conteos del material'}</Link></Button>
      <Button asChild variant="outline" size="sm"><Link prefetch={false} href={openingHref}>{review.step === 'opening' ? 'Revisar apertura' : 'Ver libro de movimientos'}</Link></Button>
    </div>
    {readyForSelection && <form className="flex flex-wrap items-center gap-3 rounded-md bg-muted/40 p-3" onSubmit={event => { event.preventDefault(); void select(); }}>
      <label className="text-sm"><input type="checkbox" required /> Confirmo usar esta apertura de MOTIL para los próximos vales de este material.</label>
      <Button type="submit" size="sm" disabled={busy}>{busy ? 'Activando…' : 'Activar descuento para este material'}</Button>
    </form>}
    {activationError && <p role="alert" className="text-sm text-destructive">{activationError}</p>}
    <BodegaPendingDeliveries key={product.id} productId={product.id} />
  </div>;
}

export function BodegaCentralPilot({ initialProductId }: { initialProductId?: string }) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(initialProductId ?? '');
  const { data: results, error: searchError, isLoading: searching, mutate: retrySearch } = useSWR<Results>(
    query ? endpoint + '?q=' + encodeURIComponent(query) : null, read, noRetry,
  );
  const { data, error, isLoading, mutate } = useSWR<CentralPilotEvidence>(
    selected ? endpoint + '?productId=' + encodeURIComponent(selected) : null, read, noRetry,
  );

  return <section className="space-y-3 rounded-lg bg-card p-4" aria-label="Piloto de conciliación de Bodega Central">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold">Revisar un material · Bodega Central</h2>
        <p className="text-sm text-muted-foreground">Cruza Laudus, conteo, apertura y vales en una pantalla. Aquí no se cambia el stock.</p>
      </div>
      {selected && <Button type="button" size="sm" variant="outline" onClick={() => void mutate()}>Actualizar evidencia</Button>}
    </div>
    {!initialProductId && <>
      <form className="flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault();
        const next = input.trim();
        if (next === query) void retrySearch();
        else setQuery(next);
        setSelected('');
      }}>
        <Input aria-label="Código o nombre del material" className="min-w-0 flex-1 basis-48" value={input} onChange={event => { setInput(event.target.value); setQuery(''); setSelected(''); }} placeholder="Código o nombre del material" maxLength={80} />
        <Button type="submit" variant="outline" disabled={input.trim().length < 2}>Buscar material</Button>
      </form>
      {searchError ? <p role="alert" className="text-sm text-destructive">No se pudo buscar el material.</p> :
        searching ? <p role="status" className="text-sm text-muted-foreground">Buscando materiales…</p> :
        results && (results.results.length > 0 ?
          <div className="space-y-1"><p className="text-xs text-muted-foreground">{results.hasMore ? 'Primeros 12 resultados. Usa el código exacto para precisar la búsqueda.' : 'Selecciona un resultado.'}</p>
            <ul className="flex flex-wrap gap-2">{results.results.map(item => <li key={item.id} className="max-w-full">
              <Button type="button" variant={selected === item.id ? 'secondary' : 'outline'} size="sm" aria-pressed={selected === item.id} className="h-auto max-w-full whitespace-normal text-left" onClick={() => setSelected(item.id)}>{item.code} · {item.name}</Button>
            </li>)}</ul>
          </div> : <p role="status" className="text-sm text-muted-foreground">No encontramos el material en el catálogo válido de MOTIL.</p>)}
    </>}
    {error ? <p role="alert" className="text-sm text-destructive">{error.message}</p> :
      isLoading ? <p role="status" className="text-sm text-muted-foreground">Consultando la evidencia del material…</p> :
      data && data.product.id === selected && <Evidence key={selected} data={data} refresh={mutate} />}
  </section>;
}
