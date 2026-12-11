'use client';

import useSWR from 'swr';
import { buildMiningPlanningHome, type DailyClosureData } from '@/lib/dashboard/mining-planning-home.mjs';

const number = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'UTC' });
function tons(amount: number, unit: string) {
  return number.format(amount) + ' ' + unit;
}

export function MinasGanttPlanVsReal({ day, sourceCutoff, userId }: { day: string; sourceCutoff: string | null; userId: string }) {
  const selectedDate = sourceCutoff && sourceCutoff <= day ? sourceCutoff : day;
  const { data, error, isLoading } = useSWR<DailyClosureData>(
    ['/api/produccion/minas/daily?date=' + encodeURIComponent(selectedDate), userId],
    async ([url]: [string, string]) => {
      const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw new Error('Cierre no disponible');
      return response.json();
    },
    { shouldRetryOnError: false },
  );
  const model = data && !error ? buildMiningPlanningHome(data, 'mining_planning_lead') : null;
  const summary = data?.monthlySummary;
  return <section className="space-y-3 rounded-md border px-3 py-3" aria-label="Plan vs. Real por faena">
    <h5 className="font-medium">Plan vs. Real por faena</h5>
    {isLoading ? <p role="status" className="text-xs text-muted-foreground">Consultando el cierre de Minas…</p>
      : error ? <p role="status" className="text-xs text-muted-foreground">No se pudo verificar el cierre de Minas.</p>
      : model && model.monthlyRows.length ? <>
        <p className="text-xs text-muted-foreground">
          {selectedDate.slice(0, 7) < day.slice(0, 7) ? 'Corte histórico · ' : ''}
          Estadísticas al {date.format(new Date((model.monthlyCutoff ?? selectedDate) + 'T12:00:00Z'))} · referencia del mismo reporte.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">{model.monthlyRows.map(row => <article key={row.key} className="space-y-1 rounded-md border p-3">
          <h6 className="font-medium">{row.name}</h6>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div><dt>Extracción reportada</dt><dd className="font-medium">{row.actual ? tons(row.actual.amount, row.actual.unit) : 'Sin dato'}</dd></div>
            <div><dt>Referencia al corte</dt><dd className="font-medium">{row.expected ? tons(row.expected.amount, row.expected.unit) : 'Sin dato'}</dd></div>
            <div><dt>Desviación</dt><dd className="font-medium">{row.gap !== null && row.actual ? tons(row.gap, row.actual.unit) : 'Sin comparación'}</dd></div>
            {row.closureCoverage?.expectedDays != null ? <div><dt>Días con extracción en cierres</dt><dd className="font-medium">{row.closureCoverage.days} de {row.closureCoverage.expectedDays}</dd></div> : null}
          </dl>
        </article>)}</div>
      </> : <p className="text-xs text-muted-foreground">{summary?.status === 'conflict' ? 'Hay estadísticas contradictorias para el corte.' : 'Sin estadísticas comparables para el período.'}</p>}
  </section>;
}
