'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import useSWR from 'swr';
import { ArrowUpRight, CalendarDays, FileSpreadsheet, RefreshCw, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { StatePanel } from '@/components/ui/state-panel';

type DailyResponse = {
  mine: string;
  selectedDate: string | null;
  availableDates: string[];
  extraction: {
    dailyTons: number | null;
    status: 'missing' | 'source_reported';
    source: { file: string; sha256: string; sheet: string | null; row: number | null; cutoff: string | null } | null;
  };
  program: {
    code: string;
    status: string;
    approvedBy: string | null;
    periodStart: string;
    periodEnd: string;
    dailyTons: number | null;
    monthlyMineTons: number | null;
    sourceReference: string | null;
    source: { file: string; sha256: string; periodStart: string | null; periodEnd: string | null } | null;
    dailyScheduleAvailable: boolean;
  } | null;
  reconciliation: 'daily_schedule_missing' | 'pending_evidence';
  note: string;
};

const tons = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });
const dateLabel = (value: string | null) => value
  ? new Date(`${value}T12:00:00`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' })
  : 'Sin fecha disponible';
const ageInDays = (value: string | null) => {
  if (!value) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const age = Math.floor((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${value}T12:00:00Z`)) / 86_400_000);
  return Number.isFinite(age) ? Math.max(0, age) : null;
};
const fetcher = async (url: string): Promise<DailyResponse> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? 'No fue posible cargar el día de producción.');
  return body as DailyResponse;
};

export default function ProduccionDiariaPeumoPage() {
  const [selectedDate, setSelectedDate] = useState('');
  const query = selectedDate ? `?date=${encodeURIComponent(selectedDate)}` : '';
  const { data, error, isLoading, mutate } = useSWR<DailyResponse>(`/api/produccion/minas/daily${query}`, fetcher, { revalidateOnFocus: false });
  const dates = useMemo(() => data?.availableDates ?? [], [data?.availableDates]);
  const sourceAge = ageInDays(data?.extraction.source?.cutoff ?? null);

  return <main className="space-y-6">
    <header className="flex flex-col gap-4 border-b border-border/70 pb-5 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="text-sm font-medium text-muted-foreground">Producción · Minas</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Producción diaria · Peumo</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">Revisa la extracción diaria reportada junto con el programa y sus respaldos. La pantalla distingue los datos diarios de los totales mensuales.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void mutate()}><RefreshCw className="mr-2 h-4 w-4" />Actualizar</Button>
        <Button asChild variant="outline"><Link href="/dashboard/produccion/actualizar-fuentes">Fuentes operacionales<ArrowUpRight className="ml-2 h-4 w-4" /></Link></Button>
      </div>
    </header>

    {isLoading ? <StatePanel tone="loading" title="Consultando extracción y programa de Peumo" /> : null}
    {error ? <StatePanel tone="error" title="No fue posible cargar Producción diaria" description={error.message} /> : null}

    {data ? <>
      <section className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <Label htmlFor="production-date">Día con evidencia disponible</Label>
          <p className="text-xs text-muted-foreground">El selector muestra fechas incluidas en la fuente semanal de extracción.</p>
        </div>
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <select id="production-date" className="h-10 min-w-56 rounded-md border bg-background px-3 text-sm" value={data.selectedDate ?? ''} onChange={(event) => setSelectedDate(event.target.value)} disabled={!dates.length}>
            {!dates.length ? <option value="">Sin fechas cargadas</option> : null}
            {dates.map((date) => <option key={date} value={date}>{dateLabel(date)}</option>)}
          </select>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <Card className="shadow-none">
          <CardHeader className="pb-2"><div className="flex items-center justify-between gap-2"><CardTitle className="text-base">Extracción del día</CardTitle><Badge variant={data.extraction.dailyTons === null ? 'outline' : 'secondary'}>{data.extraction.dailyTons === null ? 'Sin dato' : 'Reportada'}</Badge></div></CardHeader>
          <CardContent>
            <p className="text-3xl font-semibold tabular-nums">{data.extraction.dailyTons === null ? '—' : `${tons.format(data.extraction.dailyTons)} t`}</p>
            <p className="mt-1 text-sm text-muted-foreground">{dateLabel(data.selectedDate)}</p>
            <p className="mt-3 text-xs text-muted-foreground">Valor diario informado en el archivo de stock. Se mantiene separado de los despachos y de los reportes de equipos.</p>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader className="pb-2"><div className="flex items-center justify-between gap-2"><CardTitle className="text-base">Programa vigente</CardTitle><Badge variant={data.program ? 'secondary' : 'outline'}>{data.program ? (data.program.status === 'active' ? 'Vigente' : 'Aprobado') : 'Pendiente'}</Badge></div></CardHeader>
          <CardContent className="space-y-2">
            {data.program ? <>
              <p className="font-medium">{data.program.code}</p>
              <p className="text-2xl font-semibold tabular-nums">{data.program.monthlyMineTons === null ? '—' : `${tons.format(data.program.monthlyMineTons)} t`}</p>
              <p className="text-sm text-muted-foreground">Meta mensual de Peumo · {dateLabel(data.program.periodStart)} al {dateLabel(data.program.periodEnd)}</p>
              <p className="text-xs text-muted-foreground">{data.program.dailyScheduleAvailable ? 'Pauta diaria disponible.' : 'El programa registrado no trae una pauta por día; no se calcula una meta diaria estimada.'}</p>
              {data.program.approvedBy ? <p className="text-xs text-muted-foreground">Aprobó: {data.program.approvedBy}</p> : null}
            </> : <p className="text-sm text-muted-foreground">No hay un programa aprobado que cubra esta fecha y tenga una línea identificada para Peumo.</p>}
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader className="pb-2"><div className="flex items-center justify-between gap-2"><CardTitle className="text-base">Conciliación</CardTitle><Badge variant="outline">Pendiente</Badge></div></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm">{data.extraction.dailyTons === null ? 'Falta el dato diario de extracción para la fecha seleccionada.' : data.program ? 'Hay extracción diaria y programa mensual, pero falta la pauta diaria aprobada para comparar este día.' : 'Falta confirmar el programa aprobado vigente para esta fecha.'}</p>
            <p className="text-xs text-muted-foreground">MOTIL no marcará el día como conciliado mientras real y programa no correspondan al mismo período y nivel de detalle.</p>
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <Card className="shadow-none">
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><FileSpreadsheet className="h-4 w-4" />Respaldo de extracción</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {data.extraction.source ? <>
              <p className="break-words font-medium">{data.extraction.source.file}</p>
              <p className="text-muted-foreground">Corte del archivo: {dateLabel(data.extraction.source.cutoff)}{sourceAge !== null ? ` · ${sourceAge} días de antigüedad` : ''}{data.extraction.source.sheet ? ` · Hoja ${data.extraction.source.sheet}` : ''}{data.extraction.source.row ? ` · Fila ${data.extraction.source.row}` : ''}</p>
              <p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {data.extraction.source.sha256}</p>
            </> : <p className="text-muted-foreground">No hay un archivo semanal canónico de extracción cargado.</p>}
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><FileSpreadsheet className="h-4 w-4" />Respaldo del programa</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {data.program?.source ? <>
              <p className="break-words font-medium">{data.program.source.file}</p>
              <p className="text-muted-foreground">Período: {dateLabel(data.program.source.periodStart)} al {dateLabel(data.program.source.periodEnd)}</p>
              <p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {data.program.source.sha256}</p>
              {data.program.sourceReference ? <p className="text-muted-foreground">Referencia: {data.program.sourceReference}</p> : null}
            </> : <p className="text-muted-foreground">No se encontró el documento vinculado al programa aprobado.</p>}
          </CardContent>
        </Card>
      </section>

      <div className="flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
        <p className="text-muted-foreground">{data.note}</p>
      </div>
    </> : null}
  </main>;
}

