'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { toast } from 'sonner';
import { AlertTriangle, ArrowRight, Gauge, RefreshCw, Siren } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/ui/state-panel';

import { assignedWorkState, type AssignedWorkAction as TerrainAction, type AssignedWorkState } from '@/lib/maintenance/my-work-priority.mjs';

const STATE_LABELS: Record<AssignedWorkState, string> = {
  open: 'Abiertas', running: 'En curso', paused: 'Pausadas', stopped: 'Tiempo detenido',
  closed: 'Cerradas', cancelled: 'Anuladas', other: 'Otros estados',
};
const STATE_ACTIONS: Record<AssignedWorkState, string> = {
  open: 'Abrir e iniciar', running: 'Pausar o cerrar', paused: 'Reanudar o cerrar',
  stopped: 'Continuar o cerrar', closed: 'Ver historial', cancelled: 'Ver historial', other: 'Ver detalle',
};
const PAGE_SIZE = 10;
type TerrainResponse = { actions?: TerrainAction[]; history?: TerrainAction[]; identityLinked?: boolean; generatedAt?: string };
type ViewerContext = { canCreateEmergencyWorkOrder?: boolean };

async function fetcher(url: string): Promise<TerrainResponse> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No se pudo cargar tu trabajo.');
  return payload as TerrainResponse;
}

function dateContext(action: TerrainAction) {
  if (action.daysUntil == null) return 'Sin fecha de programación';
  if (action.daysUntil < 0) return 'Fecha programada vencida';
  if (action.daysUntil === 0) return 'Hoy';
  if (action.daysUntil === 1) return 'Mañana';
  return 'En ' + action.daysUntil + ' días';
}

export function MobileTerrainPanel({ canCreateEmergencyWorkOrder }: { canCreateEmergencyWorkOrder?: boolean }) {
  const { data: viewer } = useSWR<ViewerContext>(
    canCreateEmergencyWorkOrder === undefined ? '/api/maintenance/viewer-context' : null,
    async (url: string) => {
      const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'No se pudo cargar tu contexto.');
      return payload as ViewerContext;
    },
    { revalidateOnFocus: false },
  );
  const emergencyCreationAllowed = canCreateEmergencyWorkOrder ?? viewer?.canCreateEmergencyWorkOrder === true;
  const { data, error, isLoading, mutate, isValidating } = useSWR<TerrainResponse>(
    '/api/maintenance/my-work?includeHistory=1',
    fetcher,
    { refreshInterval: 30_000, revalidateOnFocus: true },
  );
  const actions = data?.actions || [];
  const history = data?.history || [];
  const allOrders = [...actions, ...history];
  const [filter, setFilter] = useState<'all' | AssignedWorkState>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const counts = Object.fromEntries(Object.keys(STATE_LABELS).map((state) => [state, allOrders.filter((order) => assignedWorkState(order) === state).length]));
  const term = search.trim().toLocaleLowerCase('es-CL');
  const filtered = allOrders.filter((order) => (filter === 'all' || assignedWorkState(order) === filter) &&
    (!term || (order.title + ' ' + order.description).toLocaleLowerCase('es-CL').includes(term)));
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const critical = actions.filter((action) => action.isCritical);
  const running = actions.find((action) => action.isRunning);
  const identityLinked = data?.identityLinked !== false;
  const previousCritical = useRef(new Set<string>());
  const hasLoaded = useRef(false);

  useEffect(() => {
    if (!data) return;
    const ids = new Set((data.actions || []).filter((action) => action.isCritical).map((action) => action.id));
    if (hasLoaded.current) {
      const added = (data.actions || []).filter((action) => action.isCritical && !previousCritical.current.has(action.id));
      if (added.length) {
        toast.warning(added.length === 1 ? 'Nueva OT crítica asignada' : 'Nuevas OT críticas asignadas', {
          description: added.length === 1 ? added[0].title + ' · Revisa la prioridad antes de continuar.' : String(added.length) + ' órdenes necesitan revisión de prioridad.',
        });
      }
    }
    previousCritical.current = ids;
    hasLoaded.current = true;
  }, [data]);

  const suggested = critical.find((action) => action.id !== running?.id) || null;

  return (
    <section className="mx-auto w-full max-w-3xl space-y-4 py-2" aria-label="Trabajo asignado en terreno">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Mantenimiento · Terreno</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Mis OT asignadas</h1>
          <p className="mt-1 text-sm text-muted-foreground">Revisa, inicia, pausa o cierra tus órdenes. La prioridad es una recomendación; tú decides.</p>
        </div>
        <Button type="button" variant="outline" size="icon" aria-label="Actualizar órdenes asignadas"
          onClick={() => void mutate()} disabled={isLoading || isValidating}>
          <RefreshCw className={'h-4 w-4 ' + (isValidating ? 'animate-spin' : '')} />
        </Button>
      </header>

      {emergencyCreationAllowed ? (
        <Button asChild className="min-h-10 w-full">
          <Link href="/dashboard/mantenimiento/ordenes-trabajo/create?mode=emergency"><Siren className="mr-2 h-4 w-4" />Crear OTe de emergencia</Link>
        </Button>
      ) : null}

      <div className="flex items-center justify-between gap-3 border-b pb-4">
        <p className="text-sm text-muted-foreground">{actions.length} activas · {allOrders.length} asignadas</p>
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard/mantenimiento/horometros/registrar"><Gauge className="mr-2 h-4 w-4" />Registrar horómetro</Link>
        </Button>
      </div>

      {critical.length > 0 && suggested ? (
        <div className="flex gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4" role="alert">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="space-y-1">
            <p className="font-semibold">OT crítica asignada · {suggested.title}</p>
            <p className="text-sm text-muted-foreground">{suggested.description}</p>
            <p className="text-sm">
              {running
                ? 'Recomendación: considera priorizar esta OT. Si cambias de trabajo, primero pausa o cierra la OT en curso.'
                : 'Recomendación: revisa esta OT antes de iniciar otro trabajo.'}
            </p>
          </div>
        </div>
      ) : null}

      {isLoading ? <StatePanel tone="loading" title="Buscando tus órdenes asignadas" className="min-h-40" /> : null}
      {error ? <StatePanel tone="error" title="No se pudieron cargar las OT" description={error.message}
        actions={<Button variant="outline" onClick={() => void mutate()}>Reintentar</Button>} /> : null}
      {!isLoading && !error && !identityLinked ? (
        <StatePanel tone="warning" title="Perfil aún no vinculado"
          description="Tu usuario debe estar asociado a una persona operativa para recibir órdenes asignadas." />
      ) : null}
      {!isLoading && !error && identityLinked && allOrders.length === 0 ? (
        <StatePanel tone="neutral" title="No tienes OT asignadas"
          description="Cuando planificación te asigne una OT, aparecerá aquí aunque esté programada para la próxima semana." />
      ) : null}

      {!isLoading && !error && identityLinked && allOrders.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2" aria-label="Filtrar por estado de OT">
            <Button type="button" size="sm" aria-pressed={filter === 'all'} variant={filter === 'all' ? 'default' : 'outline'} onClick={() => { setFilter('all'); setPage(0); }}>Todas ({allOrders.length})</Button>
            {(Object.keys(STATE_LABELS) as AssignedWorkState[]).map((state) => (
              <Button key={state} type="button" size="sm" aria-pressed={filter === state} variant={filter === state ? 'default' : 'outline'} onClick={() => { setFilter(state); setPage(0); }}>{STATE_LABELS[state]} ({counts[state] || 0})</Button>
            ))}
          </div>
          <label className="block text-sm">
            <span className="sr-only">Buscar mis OT por número o nombre</span>
            <input type="search" value={search} placeholder="Buscar OT por número o nombre" onChange={(event) => { setSearch(event.target.value); setPage(0); }} className="h-11 w-full rounded-md border border-input bg-background px-3" />
          </label>
          {pageRows.length === 0 ? <StatePanel tone="neutral" title="No hay OT para este filtro" description="Selecciona otro estado o cambia la búsqueda." /> :
          <div className="divide-y overflow-hidden rounded-lg border bg-card" aria-label="Todas mis OT, ordenadas por prioridad y fecha">
            {pageRows.map((action) => {
              const state = assignedWorkState(action);
              const active = ['open','running','paused','stopped'].includes(state);
              return (
                <Link key={action.id} href={action.href}
                  className={'group flex min-h-24 flex-wrap items-center justify-between gap-3 p-4 outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ' +
                    (active && action.isCritical ? 'border-l-4 border-l-destructive' : '')}
                  aria-label={STATE_ACTIONS[state] + ': ' + action.title + ', ' + STATE_LABELS[state]}>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{action.title}</span>
                      <Badge variant={state === 'running' ? 'default' : 'secondary'}>{STATE_LABELS[state]}</Badge>
                      {active ? <Badge variant={action.isCritical ? 'destructive' : 'outline'}>{action.priorityLabel}</Badge> : null}
                    </div>
                    <p className="text-sm leading-5">{action.description}</p>
                    {active ? <p className="text-xs text-muted-foreground">{action.evidence} · {dateContext(action)}</p> : null}
                  </div>
                  <span className="flex shrink-0 items-center gap-1 text-xs font-medium">{STATE_ACTIONS[state]}<ArrowRight className="h-4 w-4" /></span>
                </Link>
              );
            })}
          </div>}
          {filtered.length > 0 ? <div className="flex items-center justify-between gap-2 text-sm" aria-label="Paginación de mis OT">
            <Button type="button" size="sm" variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</Button>
            <span aria-live="polite">{currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, filtered.length)} de {filtered.length}</span>
            <Button type="button" size="sm" variant="outline" disabled={currentPage + 1 >= totalPages} onClick={() => setPage(currentPage + 1)}>Siguiente</Button>
          </div> : null}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Solo tus OT asignadas, incluidas las futuras y cerradas. El historial no permite reactivar cronómetros; las revisiones posteriores siguen su flujo autorizado.
      </p>
    </section>
  );
}
