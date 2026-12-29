'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

type Item = {
  canonicalProductId: string;
  productCode: string;
  productName: string;
  unitOfMeasure: string | null;
  motilOnHand: string | null;
  bookSum: string | null;
  bookDifference: string | null;
  bookConsistent: boolean;
  uniqueStockOk: boolean;
  hasOpening: boolean;
  pendingQueueCount: number;
  pendingQueueQuantity: string | null;
  laudusOnHand: number | null;
  laudusState: 'aligned' | 'diverged' | 'not_in_laudus_002';
  status: 'ready_autonomous' | 'book_out_of_sync' | 'pending_reconciliation' | 'verification_unstable';
};
type Payload = {
  summary: {
    openedCount: number;
    readyCount: number;
    bookOutOfSyncCount: number;
    verificationUnstableCount: number;
    materialsWithPendingQueueCount: number;
    readyAndLaudusAlignedCount: number;
    readyButLaudusDiffersCount: number;
    laudusAlignedCount: number;
    laudusDivergedCount: number;
    notInLaudusCount: number;
  };
  authority: { laudusFormalAuthority: boolean; cutoverRows: number };
  source: { laudusSourceDateTo: string | null; laudusSyncedAt: string | null };
  items: Item[];
};

const tabs = [
  { key: 'attention', label: 'Bloquean autonomía' },
  { key: 'ready', label: 'Listos en libro MOTIL' },
  { key: 'laudus_diff', label: 'Difieren de Laudus 002' },
  { key: 'all', label: 'Todos los abiertos' },
] as const;

const fmtAmount = (value: string | null, unit: string | null) => {
  if (value === null) return '—';
  return new Intl.NumberFormat('es-CL', { maximumFractionDigits: 6 }).format(Number(value)) + (unit ? ` ${unit}` : '');
};
const fmtNum = (n: number | null) => n === null ? '—' : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 }).format(n);

export default function MotilAutonomyPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<string>('attention');
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/bodega/motil-autonomy-readiness', { cache: 'no-store', credentials: 'include' });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || 'No se pudo cargar el estado de autonomía MOTIL.');
      setData(body);
    } catch (e: any) {
      setData(null);
      setError(e?.message || 'No se pudo cargar el estado de autonomía MOTIL.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visible = (data?.items || []).filter((item) => {
    if (tab === 'attention' && item.status === 'ready_autonomous') return false;
    if (tab === 'ready' && item.status !== 'ready_autonomous') return false;
    if (tab === 'laudus_diff' && item.laudusState === 'aligned') return false;
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return `${item.productCode} ${item.productName}`.toLowerCase().includes(needle);
  });

  const s = data?.summary;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold">Autonomía del libro MOTIL (Central 002)</h1>
          <Link href="/dashboard/bodega/contraste-central" prefetch={false} className="text-xs text-primary underline">Ver contraste paralelo MOTIL–Laudus</Link>
        </div>
        <p className="text-sm text-muted-foreground">
          Mide qué materiales abiertos en el piloto ya pueden descontarse desde el libro MOTIL sin depender de Laudus, verificando la misma regla de consistencia que exige el vale MOTIL.
        </p>
      </header>

      <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
        <strong className="text-foreground">Qué significa «listo en libro MOTIL»:</strong> material abierto con conteo aprobado, una única posición en Central 002 con saldos válidos, apertura posteada en el libro y suma exacta del libro igual a <code>warehouse_stock.quantity_on_hand</code>, sin líneas pendientes en la cola de conciliación.
        La comparación con Laudus 002 es <strong>solo informativa</strong>: una diferencia contra Laudus no bloquea un vale que ya descuenta el libro MOTIL consistente.
        {data ? data.authority.cutoverRows === 0 ? ' Laudus sigue siendo la autoridad formal registrada (cutover = 0 filas); este panel no activa cutover ni cambia reglas.' : ' Existe fila en cutover de autoridad: revisa su vigencia.' : ''}
      </div>

      {loading ? <p role="status" className="text-sm text-muted-foreground">Verificando libro, stock y cola de conciliación…</p> : null}
      {error ? (
        <div role="alert" className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p>{error} No asumas que no hay bloqueos.</p>
          <button type="button" onClick={() => void load()} className="rounded border bg-background px-2.5 py-1 text-xs font-medium">Reintentar</button>
        </div>
      ) : null}

      {data && s ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border bg-card p-3">
              <p className="text-xs text-muted-foreground">Listos para libro MOTIL</p>
              <p className="text-2xl font-semibold text-emerald-700">{s.readyCount}<span className="text-sm font-normal text-muted-foreground"> / {s.openedCount}</span></p>
            </div>
            <div className="rounded-lg border bg-card p-3">
              <p className="text-xs text-muted-foreground">Libro descuadrado / saldo inválido</p>
              <p className={`text-2xl font-semibold ${s.bookOutOfSyncCount ? 'text-red-700' : 'text-emerald-700'}`}>{s.bookOutOfSyncCount}</p>
              <p className="text-[11px] text-muted-foreground">Bloquean vale con motil_book_out_of_sync</p>
            </div>
            <div className="rounded-lg border bg-card p-3">
              <p className="text-xs text-muted-foreground">Con cola de conciliación pendiente</p>
              <p className={`text-2xl font-semibold ${s.materialsWithPendingQueueCount ? 'text-amber-700' : 'text-emerald-700'}`}>{s.materialsWithPendingQueueCount}</p>
            </div>
            <div className="rounded-lg border bg-card p-3">
              <p className="text-xs text-muted-foreground">Listos en MOTIL que difieren de Laudus 002</p>
              <p className="text-2xl font-semibold">{s.readyButLaudusDiffersCount}</p>
              <p className="text-[11px] text-muted-foreground">No bloquea el libro MOTIL</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {tabs.map((t) => (
                <button key={t.key} type="button" onClick={() => setTab(t.key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${tab === t.key ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                  {t.label}
                </button>
              ))}
            </div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código o nombre" aria-label="Filtrar por código o nombre"
              className="rounded-md border bg-background px-3 py-1.5 text-xs" />
          </div>

          {!visible.length ? (
            <p className="rounded-md border p-4 text-sm text-muted-foreground">No hay materiales en esta vista. {s.readyCount} de {s.openedCount} materiales abiertos están listos en el libro MOTIL.</p>
          ) : (
            <ul className="space-y-2">
              {visible.map((item) => (
                <li key={item.canonicalProductId} className="rounded-lg border bg-card p-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium">{item.productCode} · {item.productName}</p>
                      <p className="text-muted-foreground">Saldo MOTIL: {fmtAmount(item.motilOnHand, item.unitOfMeasure)} · Suma libro: {fmtAmount(item.bookSum, item.unitOfMeasure)}</p>
                    </div>
                    {item.status === 'ready_autonomous' ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">Listo en libro MOTIL</span>
                    ) : item.status === 'book_out_of_sync' ? (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 font-medium text-red-800">Libro/saldo inconsistente</span>
                    ) : item.status === 'verification_unstable' ? (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-900">Actividad concurrente al leer</span>
                    ) : (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900">Cola pendiente ({item.pendingQueueCount})</span>
                    )}
                  </div>
                  <div className="mt-2 space-y-1 text-muted-foreground">
                    {item.status === 'book_out_of_sync' ? (
                      <p className="text-red-700">Diferencia saldo − libro: {fmtAmount(item.bookDifference, item.unitOfMeasure)} (apertura en libro: {item.hasOpening ? 'sí' : 'no'}, posición única: {item.uniqueStockOk ? 'sí' : 'no'}). Los vales MOTIL se bloquearán con <code>motil_book_out_of_sync</code>: regulariza con conteo + ajuste oficial, nunca editando stock a mano.</p>
                    ) : null}
                    {item.status === 'verification_unstable' ? (
                      <p className="text-sky-900">El saldo cambió mientras se verificaba el libro (posible entrega o recepción concurrente). El panel no confirmó descuadre persistente: <strong>no regularices saldo</strong>; recarga en unos segundos.</p>
                    ) : null}
                    {item.status === 'pending_reconciliation' ? (
                      <p className="text-amber-800">Tiene {item.pendingQueueCount} línea(s) de vale pendientes de conciliación por {fmtAmount(item.pendingQueueQuantity, item.unitOfMeasure)}. Revisa <Link className="underline" prefetch={false} href="/dashboard/bodega/pendientes-conciliacion">Pendientes de conciliación</Link> antes de tratar el saldo como definitivo.</p>
                    ) : null}
                    <p>Contraste Laudus 002 (referencia): {item.laudusState === 'aligned' ? `alineado (${fmtNum(item.laudusOnHand)})` : item.laudusState === 'diverged' ? `Laudus 002 tiene ${fmtNum(item.laudusOnHand)} (${fmtAmount(item.motilOnHand, item.unitOfMeasure)} en MOTIL)` : 'sin posición Laudus 002 o sin mapeo SKU'}.</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </div>
  );
}
