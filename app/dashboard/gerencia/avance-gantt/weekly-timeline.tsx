'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { currentChileDate } from '@/lib/production/engineering-plan-period.mjs';
import { calendarColumns, ganttCalendar, milestoneState, plannedPercent, reportCsv } from '@/lib/gerencia/gantt-calendar.mjs';
import { ganttDevelopmentPlan } from '@/lib/gerencia/gantt-development-plan.mjs';
import { unitProgress, overallProgress, type GanttUnit } from '@/lib/gerencia/gantt-progress';
import type { MinasGanttReview } from '@/lib/gerencia/minas-gantt-types';
import { reviewEvidenceRows } from '@/lib/gerencia/operational-review-evidence.mjs';
import type { ReviewEvidence } from '@/lib/gerencia/operational-review-evidence';
import { Dependencies } from './dependencies';

const short = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('es-CL', { month: 'short', timeZone: 'UTC' });
const date = (iso: string) => short.format(new Date(iso));
const pct = (value: number | null) => value == null ? 'N/D' : value + '%';
const filters = ['Todas', 'Programadas para hoy', 'Bloqueadas', 'Hitos de Minas', 'Vencidos', 'Dependencias'];
const button = 'min-h-10 rounded-md px-3 text-xs font-medium hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground';
const labelWidth = 172;

export function WeeklyTimeline({ units, reviews = null, reviewAreas, evidenceAsOf }: { units: GanttUnit[]; reviews?: MinasGanttReview[] | null; reviewAreas?: ReviewEvidence; evidenceAsOf?: string }) {
  const [filter, setFilter] = useState('Todas');
  const [scale, setScale] = useState('Semana');
  const today = currentChileDate();
  const milestones = filter === 'Hitos de Minas' || filter === 'Vencidos';
  const areas = units.map(unit => ({
    ...unit, progress: unitProgress(unit), target: 'area-' + unit.key,
    plan: plannedPercent(unit.startsOn, unit.endsOn, today), detail: null,
  }));
  const items = (units.find(unit => unit.key === 'minas')?.workItems ?? []).map(item => ({
    ...item, name: item.title, gates: [], progress: null, target: 'hito-' + item.key, plan: null,
    detail: { ...milestoneState(item, reviews, today), owner: item.owner },
  }));
  const overdue = items.filter(item => item.detail.overdue);
  const reviewed = areas.filter(area => area.progress != null);
  const plan = reviewed.length ? Math.round(reviewed.reduce((sum, area) => sum + area.plan, 0) / reviewed.length) : null;
  const actual = overallProgress(units);
  const entries = milestones ? items : areas;
  const { weeks, rows, todayPercent } = ganttCalendar(entries, today);
  const columns = calendarColumns(weeks, scale);
  const visible = entries.flatMap((unit, index) => {
    const row = rows[index];
    if ((filter === 'Programadas para hoy' && !row.active) || (filter === 'Bloqueadas' && !row.blocked)
      || (filter === 'Vencidos' && !unit.detail?.overdue)) return [];
    return [{ unit, row }];
  });
  const viewport = useRef<HTMLDivElement>(null);
  const centerToday = useCallback(() => {
    const panel = viewport.current;
    if (!panel) return;
    panel.scrollLeft = todayPercent == null ? 0 :
      (panel.scrollWidth - labelWidth) * todayPercent / 100 - (panel.clientWidth - labelWidth) / 2;
  }, [todayPercent]);
  useEffect(() => { centerToday(); }, [centerToday, filter, scale]);

  function download() {
    const csv = reportCsv([
      ['MOTIL', 'Resumen ejecutivo', today, 'Chile'],
      ['Áreas revisadas', reviewed.length, 'Total', units.length],
      ['Plan lineal al cierre del día', pct(plan), 'Avance verificado', pct(actual)],
      ['Hitos de Minas vencidos', reviews ? overdue.length : 'Sin verificar'],
      [], ['Área', 'Inicio', 'Fin', 'Plan lineal', 'Verificado', 'Revisión', 'Bloqueada', 'Siguiente paso'],
      ...areas.map(a => [a.name, a.startsOn, a.endsOn, pct(a.plan), pct(a.progress), a.reviewedAt, a.gates.some(g => g.state === 'blocked') ? 'Sí' : 'No', a.nextDelivery]),
      [], ['Hito de Minas', 'Inicio', 'Fin original', 'Vencimiento', 'Responsable', 'Estado', 'Vencido'],
      ...items.map(i => [i.name, i.startsOn, i.endsOn, reviews ? i.detail.due : 'Sin verificar', i.owner, i.detail.status, !reviews ? 'Sin verificar' : i.detail.overdue ? 'Sí' : 'No']),
      [], ['Propuesta', 'Área', 'Tarea', 'Prioridad', 'Depende de'],
      ...ganttDevelopmentPlan.map(t => [t.key, t.unit, t.title, t.priority, t.dependsOn.join(', ')]),
      [], ...reviewEvidenceRows(reviewAreas,evidenceAsOf),
    ]);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'MOTIL-Gantt-' + today + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const minWidth = scale === 'Día' ? 40 : scale === 'Semana' ? (milestones ? 112 : 66) / 7 : Math.max(5, ...columns.map(c => 44 / c.days));
  return (
    <section aria-label="Carta Gantt" className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div><h2 className="text-lg font-semibold">Carta Gantt</h2>
          <p className="text-xs text-muted-foreground">Resumen ejecutivo · {today.split('-').reverse().join('/')} · Chile</p>
        </div>
        <button type="button" onClick={download} className={button + ' border'}>Exportar informe completo ↓ CSV</button>
      </div>
      <div className="mx-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4">
        {[['Plan lineal', pct(plan)], ['Avance verificado', pct(actual)], ['Áreas revisadas', reviewed.length + ' / ' + units.length],
          ['Hitos vencidos · Minas', reviews ? overdue.length : 'N/D']].map(([label, value]) => (
          <div className="bg-muted p-3" key={label}><p className="text-xs text-muted-foreground">{label}</p>
            <strong className="text-xl tabular-nums">{value}</strong></div>
        ))}
      </div>
      <p className="px-4 py-3 text-xs text-muted-foreground">Los promedios incluyen solo áreas revisadas. El plan supone un avance uniforme hasta el cierre de hoy. El avance verificado usa las cinco revisiones de cada área.</p>
      <div className="mx-4 mb-3 grid grid-cols-2 gap-1 sm:flex sm:flex-wrap">
        {filters.map(label => <button key={label} type="button" aria-pressed={label === filter} onClick={() => setFilter(label)} className={button}>{label}</button>)}
      </div>
      {filter === 'Dependencias' ? <Dependencies areaNames={Object.fromEntries(units.map(unit=>[unit.key,unit.name]))} /> : <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs">
          <div className="flex rounded-lg border p-0.5" role="group" aria-label="Escala">
            {['Día', 'Semana', 'Mes'].map(label => <button key={label} type="button" aria-pressed={label === scale} onClick={() => setScale(label)} className={button}>{label}</button>)}
          </div>
          <span role="status">{visible.length} de {entries.length} {milestones ? 'hitos' : 'áreas'}</span>
          {todayPercent !== null && visible.length > 0 && (
            <button type="button" onClick={centerToday} className="inline-flex min-h-10 items-center gap-2 font-medium hover:underline">
              <span className="h-3 w-0.5 bg-amber-500" />Ir a hoy
            </button>
          )}
        </div>
        <p className="px-4 pb-3 text-xs text-muted-foreground">
          {milestones ? 'Las barras muestran el plan original. El vencimiento incorpora la última revisión disponible.'
            : 'La barra clara muestra el plazo completo. El tramo oscuro indica avance verificado. Selecciona un área para ver el detalle.'}
        </p>
        {milestones && !reviews && <p role="status" className="px-4 pb-3 text-sm">Historial no disponible. No se pueden confirmar vencimientos.</p>}
        {visible.length > 0 ? (
          <div ref={viewport} className="overflow-x-auto" tabIndex={0} role="region" aria-label={milestones ? 'Calendario de hitos' : 'Calendario por área'}>
            <div style={{ minWidth: labelWidth + weeks.length * 7 * minWidth }}>
              <div className="flex border-t bg-muted/40 text-xs text-muted-foreground">
                <div style={{ width: labelWidth }} className="sticky left-0 z-10 shrink-0 border-r bg-card p-3">{milestones ? 'Hito · responsable' : 'Área · plan / verificado'}</div>
                {columns.map(({ date: start, days }) => (
                  <div key={start.getTime()} className="min-w-0 py-2 text-center shadow-[-1px_0_var(--border)_inset]" style={{ flex: days }}>
                    {scale === 'Mes' ? month.format(start) : scale === 'Día' ? start.getUTCDate() : short.format(start)}
                    <div className="text-[10px]">{scale === 'Día' ? month.format(start) : start.getUTCFullYear()}</div>
                  </div>
                ))}
              </div>
              {visible.map(({ unit, row }) => (
                <a key={unit.key} href={'#' + unit.target} className="group flex border-t text-xs hover:bg-muted/50 focus-visible:outline-offset-[-2px]"
                  title={unit.name + ' · ' + unit.startsOn + ' – ' + unit.endsOn}>
                  <div style={{ width: labelWidth }} className="sticky left-0 z-10 shrink-0 border-r bg-card px-3 py-2">
                    <div className="font-medium group-hover:underline">{unit.name}</div>
                    {unit.detail ? <>
                      <div className="my-1 text-muted-foreground">{unit.detail.owner}</div>
                      <strong className={unit.detail.overdue ? 'text-destructive' : ''}>{unit.detail.status}{unit.detail.overdue ? ' · Vencido' : ''}</strong>
                      {reviews && <div>Vence {date(unit.detail.due)} · {unit.detail.due.slice(0, 4)}</div>}
                    </> : <div className="tabular-nums">{pct(unit.plan)} / {unit.progress == null ? 'Sin revisión' : pct(unit.progress)}</div>}
                    <div className="text-[11px] text-muted-foreground">{date(unit.startsOn)} – {date(unit.endsOn)}</div>
                    {row.blocked && <strong className="text-destructive">Bloqueada</strong>}
                  </div>
                  <div className="relative flex flex-1">
                    {columns.map(column => <div key={column.date.getTime()} className="shadow-[-1px_0_var(--border)_inset]" style={{ flex: column.days }} />)}
                    <span className={'absolute top-1/2 h-5 -translate-y-1/2 overflow-hidden rounded-md ' + (row.blocked || unit.detail?.overdue ? 'bg-destructive/70' : unit.detail ? 'bg-primary/70' : 'bg-primary/20')}
                      style={{ left: row.left + '%', width: row.width + '%' }}>
                      {unit.progress != null && <span className="block h-full bg-primary" style={{ width: pct(unit.progress) }} />}
                    </span>
                    {todayPercent !== null && <span className="absolute inset-y-0 w-0.5 bg-amber-500" style={{ left: todayPercent + '%' }} />}
                    <span className="sr-only">{unit.startsOn} – {unit.endsOn}</span>
                  </div>
                </a>
              ))}
            </div>
          </div>
        ) : <p className="border-t p-4 text-sm">{milestones ? (reviews ? 'No hay hitos vencidos.' : 'Consulta el plan original en Hitos de Minas.') : 'No hay áreas con este filtro.'}</p>}
      </>}
    </section>
  );
}
