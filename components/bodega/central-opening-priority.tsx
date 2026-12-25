'use client';

import { useState, useId } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, ChevronDown, ClipboardCheck, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatePanel } from '@/components/ui/state-panel';
import { CentralOpeningEvidence } from '@/components/bodega/central-opening-evidence';
import { filterOpeningWork, summarizeOpeningWork, openingWorkGroup } from '@/lib/bodega/central-opening-worklist.mjs';

type Row = { canonical_product_id: string; sku: string; description: string | null; family: string; unit_of_measure: string; source_quantity: number; catalog_minimum: number;
  source_cutoff: string; counted_quantity: number | null; counted_at: string | null; decision: string | null; has_reference: boolean; has_photo: boolean; count_state: string };
type Payload = { warehouseCode: '002'; sourceCutoff: string | null; authorityState: string | null; total: number; counts: Record<string, number>; rows: Row[]; responsible: Array<{ name: string | null; expiresAt: string | null }>; readOnly: true; stockChanged: false };
const labels: Record<string, string> = { epp: 'EPP', repuesto: 'Repuestos', sondaje: 'Sondaje', filtro: 'Filtros' };
const states: Record<string, string> = { pending_count: 'Por contar', count_recorded: 'Pendiente de revisión', approved_recorded: 'Conteo aprobado', historical_count: 'Conteo anterior al corte', recount_required: 'Reconteo requerido', review_count: 'Evidencia ambigua' };
const fmt = (amount: number | null) => amount == null ? 'Sin conteo' : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 6 }).format(amount);
const date = (s: string | null) => s ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' }).format(new Date(s)) : 'Sin fecha';
const countHref = (id: string) => '/dashboard/bodega/conteo-motil?productId=' + encodeURIComponent(id);
const PAGE_SIZE = 8;

async function fetcher(url: string): Promise<Payload> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new Error('Tanda no verificada');
  const payload = await response.json() as Payload;
  if (!Array.isArray(payload.rows) || payload.total !== payload.rows.length || payload.warehouseCode !== '002' || payload.readOnly !== true || payload.stockChanged !== false) throw new Error('Tanda incompleta');
  return payload;
}

export function CentralOpeningPriority() {
  const { data, error, isLoading, isValidating, mutate } = useSWR<Payload>('/api/bodega/central-opening-priority', fetcher, { revalidateOnFocus: false, shouldRetryOnError: false });
  const [family, setFamily] = useState('all');
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const titleId = useId();
  if (error) return <StatePanel tone="error" title="No se pudo consultar la tanda Central" description="No se muestran cifras parciales. Puedes volver a consultar sin registrar stock." actions={<Button variant="outline" onClick={() => void mutate()}>Reintentar</Button>} />;
  if (isLoading || !data) return <StatePanel tone="loading" title="Cargando conteos de Central (002)" />;
  const summary = summarizeOpeningWork(data.rows);
  const filtered = filterOpeningWork(data.rows, { family, group, query });
  const maxPage = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, maxPage);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const next = data.rows.find(row => row.count_state === 'recount_required') ?? data.rows.find(row => row.count_state === 'pending_count');
  const stats = [
    { key: 'pending', label: 'Por contar', value: summary.pending },
    { key: 'review', label: 'Por revisar', value: summary.review },
    { key: 'approved', label: 'Aprobados', value: summary.approved },
  ];
  const selectGroup = (key: string) => { setGroup(key); setFamily('all'); setQuery(''); setPage(1); setExpanded(true); };
  return <section aria-labelledby={titleId} className="min-w-0 overflow-hidden rounded-lg border bg-card">
    <div className="space-y-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <ClipboardCheck className="mt-1 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bodega Central · 002</p>
            <h2 id={titleId} className="text-xl font-semibold tracking-tight">Conteo físico prioritario</h2>
            <p className="mt-1 text-sm text-muted-foreground">Confirma cantidad, ubicación y respaldo antes de abrir inventario.</p>
          </div>
        </div>
        <Button size="icon" variant="ghost" aria-label="Actualizar conteos" disabled={isValidating} onClick={() => void mutate()}><RefreshCw aria-hidden="true" className="h-4 w-4" /></Button>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm"><strong className="text-2xl tabular-nums">{fmt(data.total)}</strong> materiales en este corte</p>
        <p className="text-xs text-muted-foreground">Referencia Laudus: {date(data.sourceCutoff)}</p>
      </div>
      <div className="grid grid-cols-3 overflow-hidden rounded-md border bg-background" aria-label="Estado de los conteos">
        {stats.map(stat => <button key={stat.key} type="button" aria-pressed={expanded && group === stat.key} aria-controls={listId} onClick={() => selectGroup(stat.key)} className="min-w-0 border-r p-3 text-left last:border-r-0 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-muted">
          <span className="block text-xl font-semibold tabular-nums">{fmt(stat.value)}</span>
          <span className="block text-xs font-medium">{stat.label}</span>
        </button>)}
      </div>
      <div className="space-y-1 text-sm">
        <p className="font-medium">Responsables vigentes</p>
        {data.responsible.length ? <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">{data.responsible.map((r, i) => <li key={i}>{r.name || 'Sin nombre'}{r.expiresAt ? ' · apoyo hasta ' + date(r.expiresAt) : ''}</li>)}</ul> : <p className="text-muted-foreground">Sin asignación verificable.</p>}
      </div>
      {data.authorityState !== 'laudus_primary' ? <p className="rounded border border-amber-500/30 p-2 text-sm">Fuente en revisión. No se admite una apertura.</p> : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        {next ? <Button asChild className="min-h-11"><Link href={countHref(next.canonical_product_id)} prefetch={false}>Abrir {next.sku} <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></Button> : null}
        <Button className="min-h-11" variant={next ? 'outline' : 'default'} type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => { if (!expanded) { setGroup('all'); setFamily('all'); setQuery(''); setPage(1); } setExpanded(!expanded); }}>
          {expanded ? 'Ocultar materiales' : 'Ver todos los materiales'}<ChevronDown className={'h-4 w-4 ' + (expanded ? 'rotate-180' : '')} aria-hidden="true" />
        </Button>
      </div>
      <CentralOpeningEvidence />
      <p className="text-xs text-muted-foreground">Un conteo no cambia el stock. El mínimo es de catálogo, no una meta confirmada de bodega.</p>
    </div>
    <div id={listId} hidden={!expanded} className="space-y-4 border-t p-4 sm:p-5">
      <div className="flex flex-wrap gap-2" aria-label="Filtrar estado">
        {[{ key: 'all', label: 'Todos' }, ...stats].map(stat => <Button key={stat.key} size="sm" type="button" variant={group === stat.key ? 'secondary' : 'outline'} aria-pressed={group === stat.key} onClick={() => { setGroup(stat.key); setPage(1); }}>{stat.label}</Button>)}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="min-w-0 flex-1"><span className="mb-1 block text-xs font-medium">Buscar material</span><span className="relative block"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true"/><Input value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder="Código o nombre" className="min-h-10 pl-9"/></span></label>
        <label className="min-w-0 sm:w-52"><span className="mb-1 block text-xs font-medium">Familia</span><select className="h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring" value={family} onChange={e => { setFamily(e.target.value); setPage(1); }}><option value="all">Todas ({data.total})</option>{Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label} ({data.counts[key]})</option>)}</select></label>
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">{fmt(filtered.length)} materiales · página {currentPage} de {maxPage}</p>
      <div className="divide-y rounded-md border">{visible.map(row => <article className="min-w-0 space-y-3 p-3 sm:p-4" key={row.canonical_product_id}>
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0 flex-1"><p className="text-xs font-medium text-muted-foreground">{row.sku} · {labels[row.family]}</p><h3 className="break-words text-sm font-semibold">{row.description || 'Sin descripción'}</h3></div><Badge variant={openingWorkGroup(row.count_state) === 'review' ? 'secondary' : 'outline'}>{states[row.count_state] || 'Revisar evidencia'}</Badge></div>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">Referencia Laudus</p><p className="font-medium tabular-nums">{fmt(row.source_quantity)} {row.unit_of_measure}</p></div><div><p className="text-xs text-muted-foreground">Mínimo catálogo</p><p className="font-medium tabular-nums">{fmt(row.catalog_minimum)} {row.unit_of_measure}</p></div><div><p className="text-xs text-muted-foreground">Conteo físico</p><p className="font-medium tabular-nums">{fmt(row.counted_quantity)}</p></div></div>
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">{row.counted_at ? date(row.counted_at) + ' · ' : ''}Referencia {row.has_reference ? 'registrada' : 'pendiente'} · foto {row.has_photo ? 'registrada' : 'sin foto'}</p><Button asChild variant="outline" size="sm" className="min-h-10"><Link href={countHref(row.canonical_product_id)} prefetch={false}>Ver conteo <ArrowRight aria-hidden="true" className="h-4 w-4"/></Link></Button></div>
      </article>)}{!visible.length ? <p className="p-4 text-sm text-muted-foreground">No hay materiales para estos filtros.</p> : null}</div>
      <div className="flex justify-end gap-2"><Button size="sm" type="button" variant="outline" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Anterior</Button><Button size="sm" type="button" variant="outline" disabled={currentPage >= maxPage} onClick={() => setPage(currentPage + 1)}>Siguiente</Button></div>
    </div>
  </section>;
}
