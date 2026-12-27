'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { StatePanel } from '@/components/ui/state-panel';
import type { InventoryQuality } from '@/lib/finance/asset-inventory-quality.mjs';

type QualityResponse = InventoryQuality & {
  generatedAt: string;
  source: { cutoffDate: string | null; reviewStatus: string | null } | null;
};

async function fetchQuality(url: string): Promise<QualityResponse> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new Error('No se pudo verificar el inventario completo.');
  return response.json();
}

const labels: Record<string, string> = {
  location: 'Ubicación pendiente', cost_center: 'Centro pendiente', acquisition_date: 'Fecha de adquisición pendiente',
  canonical_cost: 'Costo canónico pendiente', financial_identity: 'Sin vínculo financiero', financial_conflict: 'Conflicto financiero',
  book_value: 'Sin valor libro en fuente',
};
const financeLabels: Record<string, string> = {
  single_source: 'Una fila vinculada', conflict: 'Conflicto', unlinked: 'Sin vínculo', source_unavailable: 'Fuente no disponible',
};
const labelStatusText = { unique_code: 'Código único en registro', missing_code: 'Sin código', ambiguous_code: 'Código repetido' };
const format = (value: number) => value.toLocaleString('es-CL');
const money = (value: number) => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(value);
const pageSize = 12;

export function InventoryQualityPanel() {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useSWR('/api/finance/asset-register/quality', fetchQuality, { revalidateOnFocus: false });
  const rows = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('es-CL');
    return (data?.rows || []).filter((row) =>
      (filter === 'all' || (filter === 'review' ? row.issues.length > 0 : row.issues.includes(filter))) &&
      (!term || [row.code, row.name, row.location, row.costCenter].some((value) => value?.toLocaleLowerCase('es-CL').includes(term)))
    ).sort((a, b) => (b.issues.includes('financial_conflict') ? 1 : 0) - (a.issues.includes('financial_conflict') ? 1 : 0) ||
      b.issues.length - a.issues.length || (a.code || '').localeCompare(b.code || '', 'es-CL') || a.assetId.localeCompare(b.assetId));
  }, [data, filter, query]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));

  return <section className="space-y-3 rounded-lg border bg-card p-4 sm:p-5">
    <header>
      <h2 className="text-lg font-semibold">Inventario patrimonial · conciliación</h2>
      <p className="mt-1 text-sm text-muted-foreground">Activos vigentes y su evidencia financiera. Los pendientes son datos por verificar, no activos nuevos ni bajas.</p>
    </header>
    {isLoading ? <StatePanel tone="loading" title="Contrastando las fuentes" className="border-0" /> : null}
    {error ? <StatePanel tone="error" title="Inventario no verificado" description="No mostramos cifras parciales como si fueran completas." className="border-0" /> : null}
    {!error && data ? <>
      <div className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Activos vigentes" value={data.summary.activeAssets} />
        <Metric label="Sin ubicación" value={data.summary.missingLocation} />
        <Metric label="Sin centro de costo" value={data.summary.missingCostCenter} />
        <Metric label="Sin costo canónico" value={data.summary.missingCanonicalCost} />
      </div>
      <div className="rounded-md border bg-background p-3 text-sm">
        <p className="font-medium">Registro de depreciación {data.source?.cutoffDate ? `· corte ${data.source.cutoffDate}` : ''}</p>
        {data.financial ? <>
          <p className="mt-1 text-muted-foreground">{format(data.financial.sourceRows)} filas fuente · {format(data.financial.unlinkedRows)} sin vínculo (no equivalen a activos nuevos).</p>
          <p className="mt-1">De los activos vigentes: {format(data.summary.backedBookValue)} con valor libro en una sola fila sin conflicto marcado, {format(data.summary.conflicts)} con conflicto y {format(data.summary.noFinancialLink)} sin vínculo.</p>
          {data.financial.inactiveRows || data.financial.danglingRows ? <p className="mt-1 text-muted-foreground">{format(data.financial.inactiveRows)} filas vinculadas a activos no vigentes; {format(data.financial.danglingRows)} sin contraparte existente.</p> : null}
        </> : <p className="mt-1 text-muted-foreground">No existe una fuente de depreciación disponible; no se infiere ausencia de vínculo.</p>}
        <p className="mt-1 text-xs text-muted-foreground">Valor libro de la fuente no reemplaza costo de adquisición canónico. Vista de solo lectura.</p>
      </div>
      <div className="rounded-md border bg-background p-3 text-sm">
        <p className="font-medium">Preparación de etiquetado patrimonial</p>
        <p className="mt-1">{format(data.labelPreparation.uniqueCodes)} códigos únicos · {format(data.labelPreparation.missingCodes)} sin código · {format(data.labelPreparation.ambiguousCodes)} repetidos.</p>
        <p className="mt-1 text-xs text-muted-foreground">Identidad registral únicamente. La presencia física, etiqueta instalada y valor IFRS definitivo no se certifican desde esta vista.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="inventory-quality-filter">Filtrar conciliación</label>
        <select id="inventory-quality-filter" className="rounded-md border bg-background px-3 py-2 text-sm" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }}>
          <option value="all">Todos los activos</option>
          <option value="review">Con pendientes</option>
          <option value="location">Sin ubicación</option>
          <option value="cost_center">Sin centro de costo</option>
          <option value="acquisition_date">Sin fecha adquisición</option>
          <option value="canonical_cost">Sin costo canónico</option>
          {data.financial ? <><option value="financial_conflict">Conflicto financiero</option><option value="financial_identity">Sin vínculo financiero</option></> : null}
        </select>
        <label className="sr-only" htmlFor="inventory-quality-search">Buscar activo</label>
        <input id="inventory-quality-search" placeholder="Buscar activo, código, ubicación" className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm sm:max-w-sm" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
      </div>
      <div className="divide-y rounded-md border">
        {rows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((row) => <div key={row.assetId} className="grid gap-2 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)]">
          <div className="min-w-0">
            <Link href={`/dashboard/mantenimiento/equipos/${encodeURIComponent(row.assetId)}/ficha`} className="font-medium text-primary hover:underline">{row.name || row.code || 'Activo sin nombre'}</Link>
            <p className="text-xs text-muted-foreground">{row.code || 'Sin código'} · {row.location || 'Sin ubicación'}</p>
            <p className="text-xs text-muted-foreground">{labelStatusText[row.labelStatus]}</p>
          </div>
          <div className="text-sm">{financeLabels[row.financeStatus] || 'No verificado'}{row.bookValue !== null ? <p className="text-xs text-muted-foreground">Valor libro fuente: {money(row.bookValue)}</p> : null}{row.bookValueSource ? <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">Ver respaldo del valor</summary><p className="break-all">{row.bookValueSource.sheet} · fila {row.bookValueSource.row}</p><p className="break-all">SHA-256 {row.bookValueSource.sha256}</p></details> : row.bookValue !== null ? <p className="text-xs text-muted-foreground">Referencia documental no disponible</p> : null}</div>
          <div className="flex flex-wrap items-start gap-1">{row.issues.map((issue) => <span key={issue} className="rounded border px-2 py-1 text-xs">{labels[issue] || issue}</span>)}{!row.issues.length ? <span className="text-xs text-muted-foreground">Sin pendientes detectados en esta revisión</span> : null}</div>
        </div>)}
        {!rows.length ? <StatePanel tone="neutral" title="No hay activos para este filtro" className="border-0" /> : null}
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{format(rows.length)} activos · página {currentPage}</span>
        <div className="flex gap-2">
          <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Anterior</button>
          <button type="button" disabled={currentPage * pageSize >= rows.length} onClick={() => setPage(currentPage + 1)} className="rounded border px-3 py-1.5 disabled:opacity-40">Siguiente</button>
        </div>
      </div>
    </> : null}
  </section>;
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div className="bg-card p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold tabular-nums">{format(value)}</p></div>;
}
