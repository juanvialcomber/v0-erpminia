'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';
import { ganttCalendar } from '@/lib/gerencia/gantt-calendar.mjs';
import { unitProgress, type GanttUnit } from '@/lib/gerencia/gantt-progress';

const shortDate = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const filters = ['Todas', 'Programadas para hoy', 'Bloqueadas', 'Hitos de Minas'];

export function WeeklyTimeline({ units }: { units: GanttUnit[] }) {
  const [filter, setFilter] = useState(filters[0]);
  const today = currentChileDate();
  const milestones = filter === 'Hitos de Minas';
  const entries = milestones
    ? (units.find(unit => unit.key === 'minas')?.workItems ?? []).map(item => ({
        ...item, name: item.title, gates: [], progress: null, target: 'hito-' + item.key,
      }))
    : units.map(unit => ({ ...unit, progress: unitProgress(unit), target: 'area-' + unit.key }));
  const { weeks, rows, todayPercent } = ganttCalendar(entries, today);
  const visible = entries.flatMap((unit, index) => {
    const row = rows[index];
    if ((filter === 'Programadas para hoy' && !row.active) || (filter === 'Bloqueadas' && !row.blocked)) return [];
    return [{ unit, row, progress: unit.progress }];
  });
  const viewport = useRef<HTMLDivElement>(null);
  const centerToday = useCallback(() => {
    const panel = viewport.current;
    if (!panel) return;
    const labelWidth = 152;
    panel.scrollLeft = todayPercent == null ? 0 :
      (panel.scrollWidth - labelWidth) * todayPercent / 100 - (panel.clientWidth - labelWidth) / 2;
  }, [todayPercent]);
  useEffect(() => { centerToday(); }, [centerToday, filter]);

  return (
    <section aria-label="Carta Gantt" className="min-w-0 overflow-hidden rounded-lg border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="text-lg font-semibold">Carta Gantt</h2>
          <p className="text-sm text-muted-foreground">{milestones
            ? 'Fechas del plan original. Selecciona un hito para ver su revisión y el plazo actualizado.'
            : 'Cada barra muestra el plazo previsto. Selecciona un área para revisar su avance.'}</p>
        </div>
        <div className="grid w-full grid-cols-2 gap-1 sm:flex sm:w-auto sm:flex-wrap">
          {filters.map(label => (
            <button key={label} type="button" aria-pressed={label === filter} onClick={() => setFilter(label)}
              className="min-h-10 rounded-md border px-2 py-2 text-xs font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground">
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2 px-4 pb-3 text-xs text-muted-foreground">
        <span role="status">{visible.length} de {entries.length} {milestones ? 'hitos' : 'áreas'}</span>
        {todayPercent !== null && visible.length > 0 && (
          <button type="button" onClick={centerToday} className="inline-flex items-center gap-2 font-medium text-foreground hover:underline">
            <span className="h-3 w-0.5 bg-amber-500" />Ir a hoy · {today.split('-').reverse().join('/')}
          </button>
        )}
      </div>
      <div ref={viewport} className="overflow-x-auto" tabIndex={0} role="region" aria-label={milestones ? "Calendario de hitos" : "Calendario semanal por área"}>
        <div style={{ minWidth: 152 + weeks.length * (milestones ? 112 : 66) }}>
          <div className="flex border-t text-xs text-muted-foreground">
            <div className="sticky left-0 z-10 w-[152px] shrink-0 border-r bg-card p-3">{milestones ? 'Hito · plan' : 'Área · avance'}</div>
            {weeks.map(week => (
              <div key={week.getTime()} className="flex-1 py-2 text-center">
                {shortDate.format(week)}<div className="text-[10px]">{week.getUTCFullYear()}</div>
              </div>
            ))}
          </div>
          {visible.map(({ unit, row, progress }) => (
            <a key={unit.key} href={'#' + unit.target}
              className="group flex border-t text-xs hover:bg-muted/50 focus-visible:outline-offset-[-2px]"
              title={unit.name + ' · ' + unit.startsOn + ' – ' + unit.endsOn}>
              <div className="sticky left-0 z-10 w-[152px] shrink-0 border-r bg-card px-3 py-2 group-hover:underline">
                <div className="font-medium">{unit.name}</div>
                <span className="text-muted-foreground">{milestones ? null : progress == null ? 'Sin revisión' : progress + '%'}</span>
                <div className="text-[11px] text-muted-foreground">
                  {shortDate.format(new Date(unit.startsOn))} – {shortDate.format(new Date(unit.endsOn))}
                </div>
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
