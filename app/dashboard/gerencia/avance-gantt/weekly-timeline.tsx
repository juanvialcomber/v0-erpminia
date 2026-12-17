'use client';

import { useState } from 'react';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';
import { ganttCalendar } from '@/lib/gerencia/gantt-calendar.mjs';
import { unitProgress, type GanttUnit } from '@/lib/gerencia/gantt-progress';

const shortDate = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const filters = ['Todas', 'Programadas para hoy', 'Bloqueadas'];

export function WeeklyTimeline({ units }: { units: GanttUnit[] }) {
  const [filter, setFilter] = useState(filters[0]);
  const today = currentChileDate();
  const { weeks, rows, todayPercent } = ganttCalendar(units, today);
  const visible = units.flatMap((unit, index) => {
    const row = rows[index];
    if ((filter === filters[1] && !row.active) || (filter === filters[2] && !row.blocked)) return [];
    return [{ unit, row, progress: unitProgress(unit) }];
  });

  return (
    <section aria-label="Carta Gantt" className="min-w-0 overflow-hidden rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="text-lg font-semibold">Carta Gantt</h2>
          <p className="text-sm text-muted-foreground">Cada barra muestra el plazo previsto. Selecciona un área para revisar su avance.</p>
        </div>
        <div className="flex flex-wrap gap-1">
          {filters.map(label => (
            <button key={label} type="button" aria-pressed={label === filter} onClick={() => setFilter(label)}
              className="rounded-md border px-3 py-2 text-xs font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2 px-4 pb-3 text-xs text-muted-foreground">
        <span role="status">{visible.length} de {units.length} áreas</span>
        <span>Hoy · {today.split('-').reverse().join('/')}</span>
      </div>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Calendario semanal por área">
        <div style={{ minWidth: 152 + weeks.length * 66 }}>
          <div className="flex border-t text-xs text-muted-foreground">
            <div className="sticky left-0 z-10 w-[152px] shrink-0 border-r bg-card p-3">Área · avance</div>
            {weeks.map(week => (
              <div key={week.getTime()} className="flex-1 py-2 text-center">
                {shortDate.format(week)}<div className="text-[10px]">{week.getUTCFullYear()}</div>
              </div>
            ))}
          </div>
          {visible.map(({ unit, row, progress }) => (
            <a key={unit.key} href={'#area-' + unit.key}
              className="group flex border-t text-xs hover:bg-muted/50 focus-visible:outline-offset-[-2px]"
              title={unit.name + ' · ' + unit.startsOn + ' – ' + unit.endsOn}>
              <div className="sticky left-0 z-10 w-[152px] shrink-0 border-r bg-card px-3 py-2 group-hover:underline">
                <div className="font-medium">{unit.name}</div>
                <span className="text-muted-foreground">{progress == null ? 'Sin revisión' : progress + '%'}</span>
                {row.blocked && <span className="ml-1 text-destructive">· Bloqueada</span>}
              </div>
              <div className="relative flex flex-1">
                {weeks.map(week => <div key={week.getTime()} className="flex-1 border-r last:border-0" />)}
                <span className={'absolute top-1/2 h-5 -translate-y-1/2 rounded-md ' + (row.blocked ? 'bg-destructive/75' : 'bg-primary/75')}
                  style={{ left: row.left + '%', width: row.width + '%' }} />
                {todayPercent !== null && <span className="absolute inset-y-0 w-0.5 bg-amber-500" style={{ left: todayPercent + '%' }} />}
                <span className="sr-only">{unit.startsOn} – {unit.endsOn}</span>
              </div>
            </a>
          ))}
        </div>
      </div>
      {!visible.length && <p className="border-t p-4 text-sm">No hay áreas con este filtro. Selecciona «Todas» para ver el plan completo.</p>}
    </section>
  );
}
