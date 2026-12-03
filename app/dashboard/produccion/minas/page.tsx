'use client';

import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { StatePanel } from '@/components/ui/state-panel';

type Source = { file: string; sha256: string; sheet: string | null; row: number | null; cutoff: string | null };
type Mine = { key: string; name: string; extraction: { dailyTons: number | null; source: Source | null }; program: {
  code: string; periodStart: string; periodEnd: string; monthlyMineTons: number | null; approvedBy: string | null;
  sourceReference: string | null; source: { file: string } | null;
} | null };
type DailyResponse = {
  selectedDate: string | null; availableDates: string[]; mines: Mine[]; planConflict: boolean; planDate: string;
  balance: {
    status: 'source_balanced' | 'difference' | 'pending_evidence';
    opening: number | null; transport: number | null; consumption: number | null;
    calculatedChange: number | null; closingCalculated: number | null; closingReported: number | null;
    deltas: { transport: number | null; change: number | null; stock: number | null };
    sources: Record<string, Source | null>;
    continuity: { previousClosing: number; currentOpening: number; adjustment: number; requiresReview: boolean } | null;
  };
  historicalPlantBalance: { data_status: string; closing_tons: number | null; balance_delta_tons: number | null } | null;
  note: string;
};
const tons = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });
const quantity = (value: number | null) => value === null ? 'Sin dato' : tons.format(value) + ' t';
const dateLabel = (value: string | null) => value
  ? new Date(value + 'T12:00:00').toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' })
  : 'Sin fecha disponible';
const fetcher = async (url: string): Promise<DailyResponse> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? 'No fue posible cargar el cierre.');
  return body as DailyResponse;
};
function SourceReference({ source }: { source: Source | null }) {
  return source ? <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Ver respaldo</summary>
    <p className="mt-1 break-words">{source.file} · {dateLabel(source.cutoff)}</p>
    <p>Hoja {source.sheet ?? 'sin identificar'} · Fila {source.row ?? 'sin identificar'}</p>
    <p className="break-all font-mono">SHA-256 {source.sha256}</p>
  </details> : <p className="text-xs text-muted-foreground">Sin respaldo identificado.</p>;
}
export default function ProduccionDiariaMinasPage() {
  const [selectedDate, setSelectedDate] = useState('');
  const query = selectedDate ? '?date=' + encodeURIComponent(selectedDate) : '';
  const { data, error, isLoading, mutate } = useSWR<DailyResponse>('/api/produccion/minas/daily' + query, fetcher, { revalidateOnFocus: false });
  const balance = data?.balance;
  return <main className="space-y-6">
    <header className="flex flex-col gap-4 border-b border-border/70 pb-5 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="text-sm font-medium text-muted-foreground">Producción · Minas</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Conciliación diaria Minas–Planta</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">Un cierre para Peumo, Don Jaime y Planta. Revisa el balance antes de validar la operación.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void mutate()}><RefreshCw className="mr-2 h-4 w-4" />Actualizar</Button>
        <Button asChild variant="outline"><Link href="/dashboard/produccion/actualizar-fuentes">Fuentes operacionales</Link></Button>
      </div>
    </header>
    {isLoading ? <StatePanel tone="loading" title="Consultando el cierre de las minas" /> : null}
    {error ? <StatePanel tone="error" title="No fue posible cargar el cierre" description={error.message} /> : null}
    {data && balance ? <>
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div><Label htmlFor="production-date">Día con evidencia disponible</Label>
          <p className="text-xs text-muted-foreground">Corte histórico de la última planilla canónica; no representa necesariamente hoy.</p></div>
        <select id="production-date" className="h-10 rounded-md border bg-background px-3 text-sm"
          value={data.selectedDate ?? ''} onChange={event => setSelectedDate(event.target.value)} disabled={!data.availableDates.length}>
          {!data.availableDates.length ? <option value="">Sin fechas cargadas</option> : null}
          {data.availableDates.map(date => <option key={date} value={date}>{dateLabel(date)}</option>)}
        </select>
      </section>
      <section className="grid gap-4 md:grid-cols-2">
        {data.mines.map(mine => <Card key={mine.key} className="shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-base">{mine.name}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <p className="text-2xl font-semibold tabular-nums">{quantity(mine.extraction.dailyTons)}</p>
            <p className="text-sm text-muted-foreground">Extracción reportada del día</p>
            <SourceReference source={mine.extraction.source} />
            <div className="border-t pt-3">
              <p className="text-sm">Programa vigente del mes actual: <strong>{quantity(mine.program?.monthlyMineTons ?? null)}</strong></p>
              {mine.program ? <p className="text-xs text-muted-foreground">{mine.program.code} · {dateLabel(mine.program.periodStart)} al {dateLabel(mine.program.periodEnd)}. Sin pauta diaria aprobada.</p>
                : <p className="text-xs text-muted-foreground">{data.planConflict ? 'Existen programas superpuestos; requiere revisión.' : 'Falta programa aprobado para el mes actual.'}</p>}
              {mine.program?.source ? <p className="text-xs text-muted-foreground">{mine.program.source.file} · {mine.program.sourceReference ?? 'Sin referencia de línea'}</p> : null}
            </div>
          </CardContent>
        </Card>)}
      </section>
      <Card className="shadow-none">
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-lg">Balance común de Planta</CardTitle>
          <Badge variant="outline">{balance.status === 'source_balanced' ? 'Cuadra con planilla' : balance.status === 'difference' ? 'Revisar diferencias' : 'Falta evidencia'}</Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          {[
            ['Saldo inicial', balance.opening, 'opening'],
            ['Transporte total reportado', balance.transport, 'transport'],
            ['Consumo Planta', balance.consumption, 'consumption'],
            ['Cambio neto calculado', balance.calculatedChange, 'change'],
            ['Saldo final calculado', balance.closingCalculated, ''],
            ['Saldo final reportado', balance.closingReported, 'closing'],
          ].map(([label,value,key]) => <div key={String(label)} className="border-b pb-2">
            <div className="flex justify-between gap-4 text-sm"><span>{String(label)}</span><strong className="tabular-nums">{quantity(typeof value === 'number' ? value : null)}</strong></div>
            {key ? <SourceReference source={balance.sources[String(key)] ?? null} /> : null}
          </div>)}
          <div className="space-y-1 text-sm">
            <p>Diferencia transporte vs. minas: <strong>{quantity(balance.deltas.transport)}</strong></p>
            <p>Diferencia cambio neto: <strong>{quantity(balance.deltas.change)}</strong></p>
            <p>Diferencia saldo final: <strong>{quantity(balance.deltas.stock)}</strong></p>
          </div>
          {balance.continuity?.requiresReview ? <div className="rounded border p-3 text-sm"><p className="font-medium">Ajuste de apertura pendiente de revisión: {quantity(balance.continuity.adjustment)}</p><p className="text-muted-foreground">Cierre anterior {quantity(balance.continuity.previousClosing)} · apertura reportada {quantity(balance.continuity.currentOpening)}. No se considera consumo de Planta.</p><SourceReference source={balance.sources.opening ?? null} /></div> : null}
          {data.historicalPlantBalance ? <p className="text-sm text-muted-foreground">Registro histórico de Planta: {quantity(data.historicalPlantBalance.closing_tons)} · {data.historicalPlantBalance.data_status}. Se conserva por separado.</p> : null}
          <p className="text-sm text-muted-foreground">{data.note}</p>
        </CardContent>
      </Card>
    </> : null}
  </main>;
}
