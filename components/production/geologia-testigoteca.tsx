'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { Archive, Box, Camera, Drill, History, Search, TestTube2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GeologiaBoxPhotos } from '@/components/production/geologia-box-photos';
import type {CatalogBoxEvidence,ReportedBoxSummary} from '@/lib/geology-ai/testigoteca-reported-counts.mjs';

type Hole = { id: string; hole_code: string; drilling_domain: string; drilled_depth_m?: number | null; planned_depth_m?: number | null; coordinate_reference?: string | null; collar_easting?: number | null; collar_northing?: number | null; collar_elevation?: number | null };
type CoreBox = { id: string; drill_hole_id: string; box_code: string; box_number: number; from_m: number; to_m: number; storage_location: string; version: number };
type SearchResult = { holes: Hole[]; boxMatch: CoreBox | null; more: boolean; inventoryReady: boolean; boxEvidence?:CatalogBoxEvidence|null };
type Detail = {
  hole: Hole; profile: { mine_name: string | null; sector_name: string | null; orientation_confidence?: string | null } | null;
  boxes: CoreBox[]; moreBoxes: boolean; inventoryReady: boolean; canWrite: boolean; holeImages: number | null; rigEvidenceTruncated: boolean; reportedBoxes?:ReportedBoxSummary;
  rigs: Array<{ id: string; code: string | null; name: string | null; linkedInHole: boolean; reports: number; recent: Array<{date: string | null; file: string | null; sheet: string | null; row: number | null}> }>;
  movements: CoreMovement[];
};

type CoreMovement = {box_id: string; version: number; event_type: 'received' | 'relocated'; previous_location: string | null; storage_location: string; reason: string; actorName: string | null; recorded_at: string; production_geology_core_boxes: {box_code: string} | null };
type HistoryPage = { movements: CoreMovement[]; nextBeforeVersion: number | null };

const root = '/api/produccion/geologia/testigoteca';
const uiPath = '/dashboard/produccion/geologia';
const emptyReceive = { code: '', number: '', from: '', to: '', location: '', reason: '' };
const fetchJson = async (url: string, init?: RequestInit) => {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store', ...init });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(json?.error || 'No se pudo consultar la testigoteca.');
  return json;
};
const metric = (n: number | null | undefined) => n == null ? 'No informado' : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 }).format(n) + ' m';
const calendarDate = (s:string) => s.split('-').reverse().join('/');
const number = (n:number|null) => n===null?'No verificado':n.toLocaleString('es-CL');
const displayDate = (s: string) => new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(s));
const validHoleKey = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const coverageLabels = {
  complete: 'Intervalo cubierto por cajas registradas',
  partial: 'Cobertura parcial por cajas',
  no_box: 'Sin cajas registradas para ese intervalo',
  no_interval: 'Sin intervalo verificable',
  unverified: 'Cobertura no concluyente',
} as const;
type SampleList = { samples: Array<{
  id: string; sample_code: string; depth_from_m: number | null; depth_to_m: number | null;
  sample_date: string | null; validation_status: string | null; source_file: string | null;
  coverage: {status: keyof typeof coverageLabels; spans: Array<{boxId:string;code:string;fromM:number;toM:number}>};
}>; moreSamples:boolean; inventoryComplete:boolean };

function SondajeSamples({ holeId }: { holeId: string }) {
  const { data, error, mutate } = useSWR<SampleList>(root + '/muestras?holeId=' + encodeURIComponent(holeId), fetchJson);
  return <section className="rounded-xl border bg-card p-5" aria-label="Muestras de laboratorio">
    <h4 className="font-semibold">Muestras de laboratorio</h4>
    <p className="mt-1 text-sm text-muted-foreground">Cruce por metros del mismo sondaje. No acredita la extracción ni reemplaza el informe de laboratorio.</p>
    {error ? <div className="mt-3 flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">{error.message}</p>
      <Button size="sm" type="button" variant="outline" onClick={() => void mutate()}>Reintentar</Button>
    </div> : !data ? <p role="status" className="mt-3 text-sm">Cargando muestras…</p> : <>
      {!data.inventoryComplete ? <p className="mt-2 text-xs text-muted-foreground">El cruce incluye las primeras 500 cajas registradas.</p> : null}
      {!data.samples.length ? <p className="mt-3 text-sm text-muted-foreground">No hay muestras de laboratorio vinculadas a este sondaje.</p> : null}
      <ul className="mt-3 divide-y">{data.samples.map(sample => <li key={sample.id} className="py-3 text-sm">
        <p className="font-medium">{sample.sample_code} · {coverageLabels[sample.coverage.status]}</p>
        <p className="text-xs text-muted-foreground">{metric(sample.depth_from_m)} a {metric(sample.depth_to_m)} · {sample.sample_date || 'Sin fecha'}</p>
        <p className="text-xs text-muted-foreground">Validación de la muestra: {sample.validation_status || 'Sin informar'} · Fuente: {sample.source_file || 'Sin informar'}</p>
        {sample.coverage.spans.length ? <ul className="mt-2 space-y-1 pl-3 text-xs">{sample.coverage.spans.map(span =>
          <li key={span.boxId}>Caja {span.code}: {metric(span.fromM)} a {metric(span.toM)}</li>)}</ul> : null}
      </li>)}</ul>
      {data.moreSamples ? <p className="text-xs text-muted-foreground">Se muestran las 100 muestras más recientes.</p> : null}
    </>}
  </section>;
}

function MovementList({ movements }: { movements: CoreMovement[] }) {
  return <ul className="mt-2 divide-y">{movements.map(m => <li key={m.box_id + ':' + m.version} className="py-2 text-sm">
    <p>{m.production_geology_core_boxes?.box_code || 'Caja'} · {m.event_type === 'received' ? 'Recepción' : 'Traslado'} · {displayDate(m.recorded_at)}</p>
    <p className="text-xs text-muted-foreground">{m.previous_location ? m.previous_location + ' → ' : ''}{m.storage_location} · {m.reason} · {m.actorName || 'Persona sin identificar'}</p>
  </li>)}</ul>;
}

function BoxHistory({ box }: { box: CoreBox }) {
  const [pages, setPages] = useState<Array<number | null>>([null]);
  const cursor = pages[pages.length - 1];
  const key = root + '?history=box&holeId=' + encodeURIComponent(box.drill_hole_id) + '&boxId=' + encodeURIComponent(box.id)
    + (cursor === null ? '' : '&beforeVersion=' + cursor);
  const { data, error, mutate } = useSWR<HistoryPage>(key, fetchJson);
  const next = data?.nextBeforeVersion;
  return <>
    <p className="mt-1 text-xs text-muted-foreground">Caja {box.box_code} · Página {pages.length}</p>
    {error ? <div className="mt-2 flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">{error.message}</p>
      <Button variant="outline" size="sm" type="button" onClick={() => void mutate()}>Reintentar</Button>
    </div> : !data ? <p role="status" className="mt-2 text-sm">Cargando historial de la caja…</p> :
      data.movements.length ? <MovementList movements={data.movements} /> :
        <p className="mt-2 text-sm text-muted-foreground">No hay movimientos registrados en esta página.</p>}
    {pages.length > 1 || (!error && next != null) ? <nav aria-label="Páginas del historial" className="mt-3 flex flex-wrap gap-2">
      {pages.length > 1 ? <Button type="button" size="sm" variant="outline" onClick={() => setPages(pages.slice(0, -1))}>Más recientes</Button> : null}
      {!error && next != null ? <Button type="button" size="sm" variant="outline" onClick={() => setPages([...pages, next])}>Más antiguos</Button> : null}
    </nav> : null}
  </>;
}

export function GeologiaTestigoteca() {
  const [phrase, setPhrase] = useState('');
  const [term, setTerm] = useState('');
  const [holeId, setHoleId] = useState('');
  const [boxId, setBoxId] = useState('');
  const [receive, setReceive] = useState(emptyReceive);
  const [relocate, setRelocate] = useState({ location: '', reason: '' });
  const [section, setSection] = useState('boxes');
  const [showReceive, setShowReceive] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const [allMovements, setAllMovements] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const { data: catalog, error: listError, isLoading: loadingList } = useSWR<SearchResult>(root + '?q=' + encodeURIComponent(term), fetchJson);
  const { data: currentDetail, error: detailError, isLoading: loadingDetail, mutate } = useSWR<Detail>(holeId ? root + '?holeId=' + encodeURIComponent(holeId) + (boxId ? '&boxId=' + encodeURIComponent(boxId) : '') : null, fetchJson, { keepPreviousData: true });
  const detail = currentDetail?.hole.id === holeId ? currentDetail : undefined;

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('hole');
    if (initial && validHoleKey.test(initial)) setHoleId(initial);
  }, []);
  const selectHole = (id: string, selectedBox = '') => {
    setHoleId(id);
    setBoxId(selectedBox);
    setFailure('');
    setMessage('');
    setReceive(emptyReceive);
    setRelocate({ location: '', reason: '' });
    setShowReceive(false);
    setShowMove(false);
    setAllMovements(false);
    setSection('boxes');
    const url = new URL(window.location.href);
    url.searchParams.set('tab', 'testigoteca');
    url.searchParams.set('hole', id);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  };
  const save = async (event: FormEvent, mode: 'receive' | 'relocate') => {
    event.preventDefault();
    if (!detail?.inventoryReady || !detail.canWrite || busy) return;
    const box = detail.boxes.find(row => row.id === boxId);
    if (mode === 'relocate' && !box) return;
    const body = mode === 'receive' ? { action: mode, holeId, ...receive } : { action: mode, boxId, version: box?.version, ...relocate };
    setBusy(true);
    setFailure('');
    setMessage('');
    try {
      const result = await fetchJson(root, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      await mutate();
      setBoxId(result.box.id);
      setMessage(mode === 'receive' ? 'Caja recibida y registrada.' : 'Traslado registrado.');
      setReceive(emptyReceive);
      setRelocate({ location: '', reason: '' });
      setShowReceive(false);
      setShowMove(false);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : 'No se pudo guardar.');
      if (mode === 'relocate') void mutate();
    } finally {
      setBusy(false);
    }
  };

  const selected = detail?.boxes.find(row => row.id === boxId);
  const movementBox = allMovements ? undefined : selected;
  return <section className="space-y-5" aria-label="Testigoteca">
    <header className="rounded-xl border bg-card p-5">
      <div className="flex items-center gap-2"><Archive className="h-5 w-5" /><h2 className="text-xl font-semibold">Testigoteca</h2></div>
      <p className="mt-2 text-sm text-muted-foreground">Encuentra el sondaje y las cajas que realmente se recibieron. Los conteos de los partes no se convierten en inventario.</p>
      {!listError&&catalog?.boxEvidence&&<dl className="mt-3 grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2" aria-label="Inventario físico y partes documentales">
        <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Cajas físicas registradas</dt><dd className="text-xl font-semibold tabular-nums">{number(catalog.boxEvidence.physicalBoxes)}</dd></div>
        <div className="bg-card p-3"><dt className="text-xs text-muted-foreground">Partes con conteo y sondaje vinculado</dt><dd className="text-xl font-semibold tabular-nums">{number(catalog.boxEvidence.linkedReportRows)}</dd><p className="text-xs text-muted-foreground">{catalog.boxEvidence.lastReportedDate?'Última fecha: '+calendarDate(catalog.boxEvidence.lastReportedDate)+' · No son cajas físicas.':'No acredita stock.'}</p></div>
      </dl>}
      <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); setTerm(phrase.trim()); }}>
        <div className="min-w-0 basis-52 flex-1"><Label htmlFor="core-library-search">Sondaje o código exacto de caja</Label>
          <Input id="core-library-search" className="mt-1" value={phrase} maxLength={48} onChange={e => setPhrase(e.target.value)} placeholder="Escribe el código o usa un lector" />
        </div>
        <Button type="submit"><Search className="mr-1 h-4 w-4" />Buscar</Button>
      </form>
    </header>

    <div className="grid gap-5 xl:grid-cols-[minmax(15rem,1fr)_minmax(0,3fr)]">
      <aside className="self-start rounded-xl border bg-card p-4" aria-label="Resultados de sondajes">
        <h3 className="font-semibold">Sondajes</h3>
        {loadingList ? <p role="status" className="mt-2 text-sm">Buscando…</p> : null}
        {listError ? <p role="alert" className="mt-2 text-sm text-destructive">{listError.message}</p> : null}
        {catalog && !catalog.inventoryReady ? <p className="mt-2 text-sm text-muted-foreground">Consulta de sondajes disponible. El inventario físico aún no está habilitado.</p> : null}
        {catalog?.boxMatch ? <Button type="button" variant="outline" className="mt-3 w-full justify-start" onClick={() => selectHole(catalog.boxMatch!.drill_hole_id, catalog.boxMatch!.id)}>
          Caja {catalog.boxMatch.box_code}
        </Button> : null}
        <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto xl:max-h-[32rem]">
          {catalog?.holes.map(h => <li key={h.id}>
            <button type="button" onClick={() => selectHole(h.id)} aria-pressed={h.id === holeId}
              className={`w-full rounded-md px-2 py-2 text-left text-sm hover:bg-muted ${h.id === holeId ? 'bg-muted font-semibold' : ''}`}>
              {h.hole_code} <span className="text-xs text-muted-foreground">· {metric(h.drilled_depth_m)}</span>
            </button>
          </li>)}
        </ul>
        {!listError && catalog && catalog.holes.length === 0 && !catalog.boxMatch ? <p className="mt-2 text-sm text-muted-foreground">No se encontró el código.</p> : null}
        {catalog?.more ? <p className="mt-2 text-xs text-muted-foreground">Se muestran 40 sondajes. Usa el código para acotar la búsqueda.</p> : null}
      </aside>

      <div className="space-y-5">
        {!holeId ? <div className="rounded-xl border border-dashed p-8 text-sm text-muted-foreground">Selecciona un sondaje o busca una caja para abrir la ficha.</div> : null}
        {loadingDetail && !detail ? <p role="status" className="p-4 text-sm">Cargando la ficha del sondaje…</p> : null}
        {detailError ? <p role="alert" className="rounded-xl border p-4 text-sm text-destructive">{detailError.message}</p> : null}
        {detail && !detailError ? <>
          <section className="rounded-xl border bg-card p-5" aria-label="Ficha Sondaje 360">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h3 className="text-lg font-semibold">Ficha Sondaje 360 · {detail.hole.hole_code}</h3>
                <p className="text-sm text-muted-foreground">{detail.profile?.mine_name || 'Mina sin vínculo acreditado'} · {detail.profile?.sector_name || 'Sector sin vínculo acreditado'}</p></div>
              <Link className="text-sm font-medium underline underline-offset-4" href={uiPath + '?tab=holes&hole=' + encodeURIComponent(holeId)}>Abrir expediente geológico</Link>
            </div>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Profundidad perforada</dt><dd>{metric(detail.hole.drilled_depth_m)}</dd></div>
              <div><dt className="text-muted-foreground">Profundidad planificada</dt><dd>{metric(detail.hole.planned_depth_m)}</dd></div>
              <div><dt className="text-muted-foreground">Fotos vinculadas al sondaje</dt><dd>{detail.holeImages ?? 'No verificado'}</dd></div>
            </dl>
          </section>

          <Tabs value={section} onValueChange={setSection} className="gap-3" aria-label="Secciones de Testigoteca">
            <TabsList aria-label="Vistas del sondaje" className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5">
              <TabsTrigger value="boxes"><Box aria-hidden="true" />Cajas</TabsTrigger>
              <TabsTrigger value="photos"><Camera aria-hidden="true" />Fotos</TabsTrigger>
              <TabsTrigger value="moves"><History aria-hidden="true" />Movimientos</TabsTrigger>
              <TabsTrigger value="samples"><TestTube2 aria-hidden="true" />Muestras</TabsTrigger>
              <TabsTrigger value="rigs"><Drill aria-hidden="true" />Sondas y fuentes</TabsTrigger>
            </TabsList>
            {message ? <p role="status" className="rounded-md border bg-card p-3 text-sm">{message}</p> : null}
            {failure ? <p role="alert" className="rounded-md border p-3 text-sm text-destructive">{failure}</p> : null}
            <TabsContent value="boxes">
              <section className="rounded-xl border bg-card p-5" aria-label="Inventario de cajas">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><h4 className="font-semibold">Cajas de testigos</h4>
                    {detail.inventoryReady ? <p className="text-xs text-muted-foreground">{detail.boxes.length}{detail.moreBoxes ? '+' : ''} cajas registradas en este sondaje</p> : null}</div>
                  {detail.inventoryReady && detail.canWrite ? <Button type="button" size="sm" onClick={() => { setShowReceive(!showReceive); setShowMove(false); setFailure(''); }}>{showReceive ? 'Cancelar' : 'Recibir caja'}</Button> : null}
                </div>
                {!detail.inventoryReady ? <p className="mt-2 text-sm text-muted-foreground">Inventario físico no habilitado. No se puede confirmar stock.</p> :
                  detail.boxes.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Aún no hay cajas físicas registradas para este sondaje.</p> : null}
                {detail.reportedBoxes&&<div className="mt-3 border-t pt-3" aria-label="Conteos informados del sondaje">
                  <p className="text-sm font-medium">Último conteo verificable: {detail.reportedBoxes.lastDate?calendarDate(detail.reportedBoxes.lastDate):detail.reportedBoxes.state==='empty'?'Sin registro':'No verificado'}</p>
                  {detail.reportedBoxes.state==='partial'&&<p className="mt-1 text-xs text-muted-foreground">Lectura parcial o filas no verificables. No acredita ausencia de partes.</p>}
                  {detail.reportedBoxes.latestRows.length>0&&<details className="mt-2">
                    <summary className="min-h-10 cursor-pointer text-sm font-medium">Ver conteos por parte ({detail.reportedBoxes.latestRows.length}{detail.reportedBoxes.moreLatestRows?'+':''})</summary>
                    <ul className="divide-y">{detail.reportedBoxes.latestRows.map((row,i)=><li key={row.id??i} className="py-2 text-xs">
                      <p className="text-sm font-medium">{row.shift??'Turno no informado'} · {number(row.count)} cajas informadas</p>
                      <p className="break-words text-muted-foreground">{row.file} · {row.sheet} · fila {row.line}</p>
                    </li>)}</ul>
                  </details>}
                  <p className="mt-1 text-xs text-muted-foreground">Conteo literal del parte. No suma turnos, no acredita recepción, ubicación ni existencia actual.</p>
                </div>}
                {showReceive ? <form className="mt-4 grid gap-3 rounded-lg border p-4 sm:grid-cols-2" onSubmit={e => void save(e, 'receive')}>
                  {([
                    ['code', 'Código físico de caja', 'text'], ['number', 'Número dentro del sondaje', 'numeric'],
                    ['from', 'Desde (m)', 'decimal'], ['to', 'Hasta (m)', 'decimal'],
                    ['location', 'Bodega / estante / posición', 'text'], ['reason', 'Motivo o referencia de recepción', 'text'],
                  ] as const).map(([k, label, mode]) => <div key={k}><Label htmlFor={'core-receive-' + k}>{label}</Label>
                    <Input className="mt-1" id={'core-receive-' + k} required inputMode={mode} value={receive[k]} onChange={e => setReceive(old => ({ ...old, [k]: e.target.value }))} />
                  </div>)}
                  <Button type="submit" disabled={busy}>Guardar recepción</Button>
                </form> : null}
                <ul className="mt-3 divide-y">{detail.boxes.map(box => <li key={box.id}>
                  <button type="button" aria-pressed={box.id === boxId} className="w-full rounded-md p-2 text-left text-sm hover:bg-muted aria-pressed:bg-muted aria-pressed:ring-1 aria-pressed:ring-primary"
                    onClick={() => { setBoxId(box.id); setShowMove(false); setAllMovements(false); setFailure(''); setMessage(''); setRelocate({location:'',reason:''}); }}>
                    <strong>{box.box_code}</strong> · Caja {box.box_number} · {metric(box.from_m)} a {metric(box.to_m)}
                    <span className="block text-xs text-muted-foreground">{box.storage_location}</span>
                  </button>
                </li>)}</ul>
                {detail.moreBoxes ? <p className="text-xs text-muted-foreground">Se muestran las primeras 500 cajas. Puedes buscar las demás por código exacto.</p> : null}
                {selected ? <div className="mt-4 grid gap-3 rounded-lg border bg-muted/30 p-4">
                  <div>
                    <h5 className="font-semibold">Caja {selected.box_code}</h5>
                    <p className="text-sm text-muted-foreground">{metric(selected.from_m)} a {metric(selected.to_m)} · {selected.storage_location}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setSection('photos')}>Ver fotos</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => { setAllMovements(false); setSection('moves'); }}>Ver movimientos</Button>
                    {detail.inventoryReady && detail.canWrite ? <Button type="button" size="sm" variant="outline" aria-expanded={showMove}
                      onClick={() => { setShowMove(!showMove); setFailure(''); }}>{showMove ? 'Cancelar traslado' : 'Trasladar caja'}</Button> : null}
                  </div>
                {detail.inventoryReady && detail.canWrite && showMove ? <form className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2" onSubmit={e => void save(e,'relocate')}>
                  <p className="text-sm font-medium sm:col-span-2">Trasladar {selected.box_code} · actualmente en {selected.storage_location}</p>
                  <div><Label htmlFor="core-move-location">Nueva ubicación</Label><Input id="core-move-location" required value={relocate.location} onChange={e=>setRelocate(old=>({...old,location:e.target.value}))} /></div>
                  <div><Label htmlFor="core-move-reason">Motivo del traslado</Label><Input id="core-move-reason" required value={relocate.reason} onChange={e=>setRelocate(old=>({...old,reason:e.target.value}))} /></div>
                  <Button type="submit" disabled={busy}>Registrar traslado</Button>
                </form> : null}
                </div> : null}
              </section>
            </TabsContent>
            <TabsContent value="photos">
              {selected && detail.inventoryReady ? <GeologiaBoxPhotos key={selected.id} boxId={selected.id} code={selected.box_code} canWrite={detail.canWrite} /> :
                <div className="space-y-3 rounded-xl border bg-card p-5"><p className="text-sm text-muted-foreground">Selecciona una caja para ver o agregar sus fotos.</p><Button type="button" size="sm" variant="outline" onClick={() => setSection('boxes')}>Ir a cajas</Button></div>}
            </TabsContent>
            <TabsContent value="moves">
              {detail.inventoryReady ? <section className="rounded-xl border bg-card p-5" aria-label="Historial de custodia">
                <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">{movementBox ? 'Historial de la caja' : 'Últimos movimientos del sondaje'}</h4>
                  {selected ? <Button type="button" variant="outline" size="sm" onClick={() => setAllMovements(!allMovements)}>{allMovements ? 'Solo esta caja' : 'Todas las cajas'}</Button> : null}</div>
                {movementBox ? <BoxHistory key={movementBox.id + ':' + movementBox.version} box={movementBox} /> : <>
                  <p className="mt-1 text-xs text-muted-foreground">Últimos 30 movimientos del sondaje.</p>
                  {detail.movements.length ? <MovementList movements={detail.movements} /> :
                    <p className="mt-2 text-sm text-muted-foreground">Sin movimientos recientes en el sondaje.</p>}
                </>}
              </section> : <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">El historial estará disponible al habilitar el inventario.</p>}
            </TabsContent>
            <TabsContent value="samples">
              <SondajeSamples key={holeId} holeId={holeId} />
            </TabsContent>
            <TabsContent value="rigs">
              <div className="rounded-xl border bg-card p-5">
                <h4 className="font-semibold">Sondas empleadas</h4>
                {detail.rigs.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Sin sonda vinculada ni identificada en los partes.</p> : null}
                <ul className="mt-2 divide-y">{detail.rigs.map(rig => <li key={rig.id} className="py-2 text-sm">
                  <p className="font-medium">{[rig.code, rig.name].filter(Boolean).join(' · ') || 'Equipo sin ficha visible'}</p>
                  <p className="text-xs text-muted-foreground">{rig.reports > 0 ? rig.reports + ' partes vinculados' : 'Sin partes para esta sonda'}{rig.linkedInHole ? ' · Equipo vinculado al sondaje' : ''}</p>
                  {rig.recent.length ? <details className="mt-1 text-xs"><summary className="cursor-pointer">Ver fuentes recientes</summary>
                    <ul className="mt-1 space-y-1">{rig.recent.map((x, index) => <li key={index}>{x.date || 'Sin fecha'} · {x.file || 'Fuente sin nombre'} · {x.sheet || 'Sin hoja'} · fila {x.row ?? '—'}</li>)}</ul>
                  </details> : null}
                </li>)}</ul>
                {detail.rigEvidenceTruncated ? <p className="text-xs text-muted-foreground">Se muestran hasta 1.000 partes recientes vinculados.</p> : null}
              </div>
            </TabsContent>
          </Tabs>
        </> : null}
      </div>
    </div>
  </section>;
}
