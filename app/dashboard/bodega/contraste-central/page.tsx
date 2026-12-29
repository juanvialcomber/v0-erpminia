'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

type ContrastItem = {
  canonicalProductId: string;
  productCode: string;
  productName: string;
  unitOfMeasure: string | null;
  motilOnHand: number;
  motilReserved: number;
  motilAvailable: number;
  motilDelivered: number;
  laudusOnHand: number | null;
  laudusSkuCount: number;
  mappingState: 'unmapped' | 'multiple_skus' | 'mapped';
  difference: number | null;
  status: 'aligned' | 'diverged' | 'not_in_laudus_002';
  bookState: 'consistent' | 'out_of_sync' | 'unknown';
  bookDelta: number | null;
  laudusSourceDateTo: string | null;
};

type ContrastResponse = {
  readOnly: boolean;
  summary: {
    openedCount: number;
    comparedCount: number;
    alignedCount: number;
    divergedCount: number;
    notInLaudusCount: number;
    bookOutOfSyncCount: number;
    totalMotilOnHand: number;
    totalMotilAvailable: number;
    totalMotilDelivered: number;
  };
  source: { laudusSourceDateTo: string | null; laudusSyncedAt: string | null };
  authority: { cutoverRows: number };
  items: ContrastItem[];
  generatedAt: string;
};

const filters = [
  { key: 'all', label: 'Todos' },
  { key: 'diverged', label: 'Con diferencia' },
  { key: 'aligned', label: 'Alineados' },
  { key: 'not_in_laudus_002', label: 'Sin posición en Laudus 002' },
  { key: 'book_out_of_sync', label: 'Libro MOTIL inconsistente' },
];

const fmt = (n: number | null) => n === null ? '—' : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 }).format(n);
const fmtDate = (s: string | null) => s ? new Date(s).toLocaleString('es-CL', { timeZone: 'America/Santiago' }) : '—';

function statusBadge(item: ContrastItem) {
  if (item.status === 'aligned') return <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">Alineado</span>;
  if (item.status === 'diverged') return <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Diferencia</span>;
  return <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Sin posición Laudus 002</span>;
}

export default function ContrasteCentralPage() {
  const [state, setState] = useState('all');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState<ContrastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ state });
      if (q) params.set('q', q);
      const res = await fetch(`/api/bodega/motil-laudus-contrast?${params.toString()}`, { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || 'No se pudo cargar el contraste.');
      setData(body);
    } catch (e: any) {
      setError(e?.message || 'No se pudo cargar el contraste.');
    } finally {
      setLoading(false);
    }
  }, [state, q]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Contraste paralelo · MOTIL vs Laudus Central 002</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            Solo lectura. Compara el saldo físico abierto en MOTIL (bodega 002) con el stock de Laudus de la bodega <code>002</code> exclusivamente,
            junto a lo entregado por vales en MOTIL. No modifica saldos ni activa el cambio de autoridad.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void load()} disabled={loading} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50">
            {loading ? 'Actualizando…' : 'Actualizar'}
          </button>
          <Link href="/dashboard/bodega/vales" className="rounded-md border px-3 py-1.5 text-sm">Ir a vales</Link>
        </div>
      </div>

      {error && <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div>}

      {data && <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Abiertos en MOTIL</p><p className="text-xl font-semibold">{data.summary.openedCount}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Alineados</p><p className="text-xl font-semibold text-emerald-700">{data.summary.alignedCount}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Con diferencia</p><p className="text-xl font-semibold text-amber-700">{data.summary.divergedCount}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Sin posición Laudus 002</p><p className="text-xl font-semibold">{data.summary.notInLaudusCount}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Entregado en MOTIL</p><p className="text-xl font-semibold">{fmt(data.summary.totalMotilDelivered)}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Libro MOTIL inconsistente</p><p className="text-xl font-semibold text-red-700">{data.summary.bookOutOfSyncCount}</p></div>
        </div>

        <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
          <p>Corte de origen Laudus 002: <strong>{fmtDate(data.source.laudusSourceDateTo)}</strong> · Última sincronización Laudus: <strong>{fmtDate(data.source.laudusSyncedAt)}</strong></p>
          <p>Cutover <code>bodega_stock_authority_cutovers</code>: {data.authority.cutoverRows} filas (Laudus sigue como referencia mientras el corte esté en 0). Una diferencia no es un ajuste automático: puede reflejar entregas hechas en MOTIL que aún no se registran en Laudus.</p>
          {data.summary.bookOutOfSyncCount > 0 && <p className="font-medium text-red-700">Atención: hay materiales cuya suma del libro MOTIL no coincide con su saldo físico; el RPC de entrega los bloquea con <code>motil_book_out_of_sync</code>.</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1">
            {filters.map((f) => (
              <button key={f.key} type="button" onClick={() => setState(f.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${state === f.key ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'}`}>
                {f.label}
              </button>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); }} className="flex gap-2">
            <input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Código o descripción" className="rounded-md border bg-background px-2.5 py-1 text-sm" />
            <button type="submit" className="rounded-md border px-3 py-1 text-sm">Buscar</button>
          </form>
        </div>

        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Material</th>
                <th className="px-3 py-2 font-medium text-right">MOTIL físico</th>
                <th className="px-3 py-2 font-medium text-right">Reservado / disp.</th>
                <th className="px-3 py-2 font-medium text-right">Entregado MOTIL</th>
                <th className="px-3 py-2 font-medium text-right">Laudus 002</th>
                <th className="px-3 py-2 font-medium text-right">Dif. (MOTIL−Laudus)</th>
                <th className="px-3 py-2 font-medium">Estado</th>
                <th className="px-3 py-2 font-medium">Libro MOTIL</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.canonicalProductId} className="border-t align-top">
                  <td className="px-3 py-2">
                    <p className="font-medium">{item.productCode}</p>
                    <p className="text-muted-foreground">{item.productName}{item.unitOfMeasure ? ` · ${item.unitOfMeasure}` : ''}</p>
                  </td>
                  <td className="px-3 py-2 text-right font-medium">{fmt(item.motilOnHand)}</td>
                  <td className="px-3 py-2 text-right">{fmt(item.motilReserved)} / {fmt(item.motilAvailable)}</td>
                  <td className="px-3 py-2 text-right">{fmt(item.motilDelivered)}</td>
                  <td className="px-3 py-2 text-right">{fmt(item.laudusOnHand)}{item.laudusSkuCount > 1 ? <span className="block text-[10px] text-amber-700">{item.laudusSkuCount} SKU Laudus</span> : null}</td>
                  <td className={`px-3 py-2 text-right font-medium ${item.difference ? 'text-amber-800' : ''}`}>{fmt(item.difference)}</td>
                  <td className="px-3 py-2">{statusBadge(item)}</td>
                  <td className="px-3 py-2">
                    {item.bookState === 'consistent'
                      ? <span className="text-emerald-700">Cuadra</span>
                      : item.bookState === 'out_of_sync'
                        ? <span className="font-medium text-red-700">No cuadra ({fmt(item.bookDelta)})</span>
                        : <span>Sin verificar</span>}
                  </td>
                </tr>
              ))}
              {!data.items.length && <tr className="border-t"><td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">No hay materiales que coincidan con este filtro.</td></tr>}
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}
