'use client';

import { AlertCircle, AlertTriangle, CalendarDays, CheckCircle2, CircleDashed, Clock3, UserRound } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import useSWR from 'swr';
import { currentPhase, ganttUnits, overallProgress, unitProgress } from '@/lib/gerencia/gantt-progress';

type GanttAssignee = { fullName: string; roleKey: string };
type GanttAssigneeResponse = { assignees: GanttAssignee[] };

async function fetchAssignees(url: string): Promise<GanttAssigneeResponse> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new Error('No se pudo verificar el equipo activo.');
  return response.json();
}

function usersForRoleKeys(roleKeys: string[], assignees: GanttAssignee[] = []) {
  return [...new Set(assignees.filter((person) => roleKeys.includes(person.roleKey)).map((person) => person.fullName))];
}

const date = new Intl.DateTimeFormat('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });

function stateLabel(state: 'verified' | 'pending' | 'blocked') {
  if (state === 'verified') return 'Verificado';
  if (state === 'blocked') return 'Bloqueado';
  return 'Pendiente';
}

export default function GanttProgressPage() {
  const { user, loading, role } = useAuth();
  const overall = overallProgress();
  const phase = currentPhase();
  const reviewedUnits = ganttUnits.filter((unit) => unit.reviewedAt).length;
  const canViewRoster = ['superadmin', 'admin', 'manager'].includes(role || '');
  const { data: roster, error: rosterError } = useSWR<GanttAssigneeResponse>(
    user && canViewRoster ? '/api/gerencia/gantt/minas-assignees' : null,
    fetchAssignees,
    { revalidateOnFocus: true, dedupingInterval: 60_000 },
  );

  if (loading) return <div className="flex min-h-[50vh] items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-b-primary" /></div>;
  if (!user || !['superadmin','admin','manager'].includes(role || '')) {
    return <div className="flex min-h-[50vh] items-center justify-center p-4"><Card className="max-w-md border-destructive/30 bg-destructive/5"><CardContent className="flex gap-3 p-4"><AlertCircle className="h-5 w-5 shrink-0 text-destructive" /><div><h2 className="font-semibold text-destructive">Acceso denegado</h2><p className="mt-1 text-sm text-muted-foreground">Esta vista está reservada a Gerencia y Administración.</p></div></CardContent></Card></div>;
  }

  return (
    <div className="space-y-6">
      <header className="border-b pb-5">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Gerencia · Carta Gantt</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Avance del Gantt</h1>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
          El porcentaje se deriva de cinco gates verificables por unidad. Un módulo sin revisión no se interpreta como 0%: se muestra N/D.
        </p>
      </header>

      <section className="grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-2 xl:grid-cols-4">
        <div className="bg-card p-5">
          <p className="text-xs text-muted-foreground">Avance global revisado</p>
          <p className="mt-1 text-3xl font-semibold tracking-tight">{overall == null ? 'N/D' : `${overall}%`}</p>
          <p className="mt-1 text-xs text-muted-foreground">Promedio simple sólo entre unidades con revisión vigente.</p>
        </div>
        <div className="bg-card p-5">
          <p className="text-xs text-muted-foreground">Fase actual</p>
          <p className="mt-1 text-xl font-semibold tracking-tight">{phase}</p>
          <p className="mt-1 text-xs text-muted-foreground">Ingeniería y Proyectos permanece transversal.</p>
        </div>
        <div className="bg-card p-5">
          <p className="text-xs text-muted-foreground">Cobertura de evaluación</p>
          <p className="mt-1 text-xl font-semibold tracking-tight">{reviewedUnits}/{ganttUnits.length} unidades</p>
          <p className="mt-1 text-xs text-muted-foreground">Las unidades sin revisión permanecen N/D y no entran al promedio.</p>
        </div>
        <div className="bg-card p-5">
          <p className="text-xs text-muted-foreground">Regla de avance</p>
          <p className="mt-1 text-xl font-semibold tracking-tight">5 gates × 20%</p>
          <p className="mt-1 text-xs text-muted-foreground">Datos · Flujo · Roles · QA · Aceptación.</p>
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border bg-card" aria-label="Avance por unidad">
        <div className="border-b px-5 py-4">
          <h2 className="text-lg font-semibold">Unidades</h2>
          <p className="text-sm text-muted-foreground">Cada porcentaje conserva evidencia y próxima entrega.</p>
        </div>
        <div className="divide-y">
          {ganttUnits.map((unit) => {
            const progress = unitProgress(unit);
            const verified = unit.gates.filter((gate) => gate.state === 'verified').length;
            const blocked = unit.gates.some((gate) => gate.state === 'blocked');

            return (
              <article key={unit.key} className="space-y-4 px-5 py-5">
                <div className="grid gap-4 lg:grid-cols-[220px_1fr_100px] lg:items-center">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold">{unit.name}</h3>
                      <span className="rounded-full border px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{unit.sourceStatus}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{unit.phase}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {date.format(new Date(`${unit.startsOn}T12:00:00`))} → {date.format(new Date(`${unit.endsOn}T12:00:00`))}
                    </p>
                  </div>
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                      <span className="text-muted-foreground">{verified}/5 gates verificados</span>
                      <span className="font-medium">{progress == null ? 'N/D' : `${progress}%`}</span>
                    </div>
                    <Progress value={progress ?? 0} aria-label={progress == null ? `${unit.name}: sin evaluación` : `${unit.name}: ${progress}%`} />
                  </div>
                  <div className="text-right">
                    {blocked ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive"><AlertTriangle className="h-3.5 w-3.5" />BLOCK</span>
                    ) : progress == null ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"><CircleDashed className="h-3.5 w-3.5" />N/D</span>
                    ) : progress === 100 ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium"><CheckCircle2 className="h-3.5 w-3.5" />PASS</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium"><Clock3 className="h-3.5 w-3.5" />HOLD</span>
                    )}
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                  {unit.gates.map((gate) => (
                    <details key={gate.key} className="rounded-md border bg-muted/10 px-3 py-2">
                      <summary className="cursor-pointer text-xs font-medium">
                        {gate.label}
                        <span className="ml-2 text-[10px] text-muted-foreground">{stateLabel(gate.state)}</span>
                      </summary>
                      <p className="mt-2 text-xs text-muted-foreground">{gate.evidence || 'Sin evidencia registrada todavía.'}</p>
                    </details>
                  ))}
                </div>

                <div className="grid gap-3 rounded-md bg-muted/25 px-4 py-3 text-sm md:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">Próxima entrega</p>
                    <p className="mt-1">{unit.nextDelivery}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">Bloqueo</p>
                    <p className="mt-1">{unit.blocker || 'Sin bloqueo registrado.'}</p>
                  </div>
                </div>

                {unit.workItems?.length ? (
                  <section className="space-y-3" aria-label={`Bloques de trabajo de ${unit.name}`}>
                    <div>
                      <h4 className="font-semibold">Bloques con usuarios de Minas</h4>
                      <p className="mt-1 text-xs text-muted-foreground">{unit.workPlanNote}</p>
                    </div>
                    <div className="grid gap-3 xl:grid-cols-2">
                      {unit.workItems.map((item) => {
                        const names = usersForRoleKeys(item.assigneeRoleKeys, roster?.assignees);
                        return (
                          <article key={item.key} className="rounded-md border p-3">
                          <div className="flex items-start justify-between gap-3">
                            <h5 className="text-sm font-medium">{item.title}</h5>
                            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${item.state === 'blocked' ? 'border-destructive/40 text-destructive' : 'text-muted-foreground'}`}>
                              {item.state === 'blocked' ? 'Bloqueado' : 'Pendiente'}
                            </span>
                          </div>
                          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />{date.format(new Date(`${item.startsOn}T12:00:00`))}{item.startsOn !== item.endsOn ? ` → ${date.format(new Date(`${item.endsOn}T12:00:00`))}` : ''}</p>
                          <p className="mt-2 flex items-start gap-1.5 text-xs"><UserRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span><span className="font-medium">Responsable:</span> {item.owner}</span></p>
                          <p className="mt-1 pl-5 text-xs text-muted-foreground"><span className="font-medium">Apoyo:</span> {item.contributors.join(' · ')}</p>
                          <p className="mt-1 pl-5 text-xs text-muted-foreground"><span className="font-medium">Usuarios activos vinculados:</span> {rosterError ? 'No se pudieron verificar en este momento.' : !roster ? 'Cargando asignaciones…' : names.length ? names.join(' · ') : 'Sin perfil activo vinculado a estos cargos; confirmar responsable.'}</p>
                          <p className="mt-2 border-t pt-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">Aceptación:</span> {item.acceptance}</p>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                <p className="text-[11px] text-muted-foreground">
                  Última revisión: {unit.reviewedAt ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(unit.reviewedAt)) : 'pendiente'}.
                </p>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
