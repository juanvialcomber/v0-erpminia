'use client';

import Link from 'next/link';
import { ArrowRight, Plus, Search } from 'lucide-react';
import { PROJECT_EVIDENCE_HREF } from '@/lib/project-control/progress-evidence.mjs';
import { sharedProjectHref } from '@/lib/project-control/project-review-links.mjs';
import { CanonicalWorkbookReview } from '@/components/project-control/canonical-workbook-review';
import { SharedProjectPortfolio } from '@/components/project-control/shared-project-portfolio';
import { FormEvent, useRef, useState } from 'react';
import useSWR from 'swr';
import { MopEngineeringAssistant } from '@/components/engineering/mop-assistant';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderContent, PageHeaderDescription, PageHeaderEyebrow, PageHeaderTitle } from '@/components/ui/page-header';
import { StatePanel } from '@/components/ui/state-panel';

type ProjectDraft = {
  id: string;
  project_name: string;
  requesting_area: string;
  need_summary: string;
  objective: string | null;
  location: string | null;
  target_date: string | null;
  source_reference: string | null;
  status: 'draft';
  created_at: string;
  updated_at: string;
};

type Discovery = {
  portfolio: { status: string; projects: ProjectDraft[]; total: number };
  controls: { approvalsEnabled: boolean; budgetsConnected: boolean; verifiedPhysicalProgressAvailable: boolean };
  nextAction: string;
};

type DraftForm = {
  project_name: string;
  requesting_area: string;
  need_summary: string;
  objective: string;
  location: string;
  target_date: string;
  source_reference: string;
};

const EMPTY_FORM: DraftForm = {
  project_name: '',
  requesting_area: '',
  need_summary: '',
  objective: '',
  location: '',
  target_date: '',
  source_reference: '',
};

const fieldClass = 'min-h-10 w-full rounded-md bg-muted/60 px-3 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring';
const labelClass = 'grid gap-1.5 text-sm font-medium text-foreground';

const fetcher = async (url: string): Promise<Discovery> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || 'No se pudo consultar la cartera');
  return result;
};

type ProgressSnapshot = { area: 'engineering'; projects: Array<{id: string; physical_progress_pct: number | null}> };
const filters = [['all','Todas'],['source','Sin referencia'],['date','Sin fecha'],['progress','Sin avance registrado'],['recorded','Con avance registrado']] as const;
type Filter = typeof filters[number][0];
const sourceDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'UTC' });
const updateDate = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'America/Santiago' });
const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const progressFetcher = async (url: string): Promise<ProgressSnapshot> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new Error('No se pudo consultar el avance físico');
  const result = await response.json();
  if (result?.area !== 'engineering' || !Array.isArray(result.projects)) throw new Error('Avance físico no verificable');
  return result;
};
function formatDate(value: string, isTarget=false) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Fecha no verificable' : (isTarget?sourceDate:updateDate).format(date);
}
function recordedProgress(value: number|null|undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

export default function IngenieriaProyectosPage() {
  const { data, error, isLoading, mutate } = useSWR<Discovery>('/api/ingenieria/proyectos', fetcher);
  const [form, setForm] = useState<DraftForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const intakeHeading = useRef<HTMLHeadingElement>(null);
  const targetDateField = useRef<HTMLInputElement>(null);
  const sourceField = useRef<HTMLInputElement>(null);
  const { data: progress, error: progressError } = useSWR<ProgressSnapshot>(data ? '/api/project-control/portfolio?year=2027' : null, progressFetcher);
  const projects = [...(data?.portfolio.projects ?? [])].sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
  const progressById = new Map(progress?.projects.map(project => [project.id, project.physical_progress_pct]));
  const queryKey = normalized(query.trim());
  const missingSource = projects.filter(project => !project.source_reference?.trim()).length;
  const missingDate = projects.filter(project => !project.target_date).length;
  const withProgress = projects.filter(project => recordedProgress(progressById.get(project.id))).length;
  const progressFilterReady=Boolean(progress&&!progressError);
  const activeFilter=(filter==='progress'||filter==='recorded')&&!progressFilterReady?'all':filter;
  const visible = projects.filter(project =>
    (!queryKey || normalized([project.project_name, project.requesting_area, project.location ?? ''].join(' ')).includes(queryKey)) &&
    (activeFilter === 'all' ||
      (activeFilter === 'source' && !project.source_reference?.trim()) ||
      (activeFilter === 'date' && !project.target_date) ||
      (activeFilter === 'progress' && progressById.get(project.id) === null) ||
      (activeFilter === 'recorded' && recordedProgress(progressById.get(project.id)))));
  const progressLabel = (id: string) => {
    const value = progressById.get(id);
    if (recordedProgress(value)) return value.toLocaleString('es-CL') + '% registrado';
    if (progressError || (progress && !progressById.has(id))) return 'Avance no disponible';
    return progress ? 'Avance sin registro' : 'Consultando avance…';
  };

  function openQueue(next: Filter) {
    setFilter(next);
    setQuery('');
    queueHeading.current?.focus({preventScroll:true});
    queueHeading.current?.scrollIntoView({block:'nearest'});
  }

  function showIntake(field?: HTMLInputElement | null) {
    const target = field ?? intakeHeading.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }

  function change<K extends keyof DraftForm>(key: K, value: DraftForm[K]) {
    setForm(current => ({ ...current, [key]: value }));
    setSaved(false);
  }

  function edit(project: ProjectDraft) {
    setEditingId(project.id);
    setForm({
      project_name: project.project_name,
      requesting_area: project.requesting_area,
      need_summary: project.need_summary,
      objective: project.objective || '',
      location: project.location || '',
      target_date: project.target_date || '',
      source_reference: project.source_reference || '',
    });
    setSaveError('');
    setSaved(false);
    const hasSource = Boolean(project.source_reference?.trim());
    const hasDate = Boolean(project.target_date);
    showIntake(hasSource && !hasDate ? targetDateField.current : hasDate && !hasSource ? sourceField.current : null);
  }

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setSaveError('');
    setSaved(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError('');
    setSaved(false);
    try {
      const response = await fetch('/api/ingenieria/proyectos', {
        method: editingId ? 'PATCH' : 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, id: editingId }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || 'No se pudo guardar el borrador');
      await mutate();
      resetForm();
      setSaved(true);
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : 'No se pudo guardar el borrador');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto max-w-[1360px] space-y-5 px-2 pb-10 pt-2 sm:space-y-6 sm:px-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeader className="border-0 pb-0">
          <PageHeaderContent>
            <PageHeaderEyebrow>Ingeniería y Proyectos / Cartera</PageHeaderEyebrow>
            <PageHeaderTitle className="font-heading text-[clamp(1.75rem,3vw,2.5rem)] font-light tracking-tight">Proyectos de Ingeniería</PageHeaderTitle>
            <PageHeaderDescription>Revisa el último avance físico registrado y encuentra los antecedentes que faltan en cada ficha.</PageHeaderDescription>
          </PageHeaderContent>
        </PageHeader>
      <Link href="/dashboard/traspasos/conformidad" className="text-sm font-medium text-primary underline underline-offset-4">Registrar conformidad de servicios</Link>
        <div className="flex flex-wrap gap-2">
          {data&&<Button asChild size="lg" variant="ghost" className="h-11 bg-muted/70">
            <Link href={PROJECT_EVIDENCE_HREF} prefetch={false}>Evidencia de avance <ArrowRight aria-hidden="true"/></Link>
          </Button>}
          <Button asChild size="lg" variant="ghost" className="h-11 bg-muted/70">
            <Link href="/dashboard/ingenieria/proyectos/cierre-mensual">Revisión mensual <ArrowRight aria-hidden="true"/></Link>
          </Button>
          {data ? <Button type="button" size="lg" className="h-11" onClick={() => showIntake()}><Plus aria-hidden="true"/>{editingId ? 'Ir a la edición' : 'Nueva ficha'}</Button> : null}
        </div>
      </div>

      {isLoading ? <StatePanel title="Cargando cartera" description="Verificando el acceso de Ingeniería." className="min-h-0 py-4" /> : null}
      {error ? <StatePanel tone="error" title="No fue posible cargar la cartera" description={error.message} actions={<Button variant="ghost" onClick={() => void mutate()}>Reintentar</Button>} className="min-h-0 py-4" /> : null}

      {data ? <>
        <section aria-label="Estado de las fichas consultadas" className="grid grid-cols-2 gap-1 rounded-xl bg-muted/50 p-1 sm:grid-cols-4">
          {([
            ['all', 'Borradores consultados', projects.length],
            ['date', 'Sin fecha objetivo', missingDate],
            ['source', 'Sin referencia de origen', missingSource],
            ['recorded', 'Con avance registrado', progressFilterReady ? withProgress : '—'],
          ] as const).map(([value,label,count]) => <button key={value} type="button"
            disabled={value==='recorded'&&!progressFilterReady}
            aria-pressed={activeFilter===value&&!queryKey}
            onClick={()=>openQueue(value)}
            className={`group flex min-w-0 flex-col items-start gap-1 rounded-lg px-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-65 sm:px-5 sm:py-4 ${activeFilter===value&&!queryKey?'bg-primary/12':'bg-card hover:bg-card/60'}`}>
            <span className="font-heading text-2xl font-medium tabular-nums sm:text-3xl">{count}</span>
            <span className="flex w-full items-start justify-between gap-1 text-xs leading-5 text-muted-foreground">
              {label}<ArrowRight className="mt-0.5 size-3.5 shrink-0 group-disabled:invisible" aria-hidden="true"/>
            </span>
          </button>)}
        </section>
        <section aria-labelledby="engineering-projects-queue" className="space-y-3 rounded-xl bg-card p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 ref={queueHeading} tabIndex={-1} id="engineering-projects-queue" className="scroll-mt-20 rounded-sm font-heading text-base font-medium focus-visible:outline-2 focus-visible:outline-primary">Fichas guardadas</h2>
              <p className="mt-1 text-xs text-muted-foreground">Cada ficha es un borrador: no aprueba alcance, presupuesto ni programa.</p>
            </div>
            <label className="flex min-w-0 grow items-center gap-2 rounded-md bg-muted/60 px-3 focus-within:ring-2 focus-within:ring-ring sm:max-w-72">
              <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
              <span className="sr-only">Buscar proyecto, área o ubicación</span>
              <input type="search" className="h-11 w-full min-w-0 bg-transparent text-sm outline-none" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar proyecto, área o ubicación"/>
            </label>
          </div>
          <div role="group" aria-label="Filtrar fichas" className="flex flex-wrap items-center gap-1">
            {filters.map(([value,label]) => <Button type="button" key={value} variant="ghost" className={activeFilter === value ? 'h-11 bg-primary/12' : 'h-11 text-muted-foreground'} aria-pressed={activeFilter === value} disabled={(value === 'progress'||value === 'recorded') && !progressFilterReady} onClick={() => setFilter(value)}>{label}</Button>)}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <p className="text-xs text-muted-foreground" role="status">{visible.length} de {projects.length} fichas consultadas</p>
            {query||filter!=='all'?<Button type="button" variant="ghost" className="min-h-10" onClick={()=>openQueue('all')}>Limpiar filtros</Button>:null}
          </div>
          {data.portfolio.total>projects.length ? <p className="text-xs text-muted-foreground">La consulta muestra {projects.length} de {data.portfolio.total} fichas; los indicadores se limitan a las consultadas.</p> : null}
          {progressError ? <p className="text-xs text-muted-foreground">El último avance físico no está disponible en esta consulta.</p> : null}
          {visible.length ? <ul className="grid gap-1 rounded-lg bg-muted/30 p-1.5">
            {visible.map(project => {
              const value = progressById.get(project.id);
              const hasSource = Boolean(project.source_reference?.trim());
              const action = !project.target_date && !hasSource ? 'Completar antecedentes'
                : !project.target_date ? 'Completar fecha'
                : !hasSource ? 'Agregar referencia'
                : 'Continuar ficha';
              return <li key={project.id} className="grid min-w-0 gap-2 rounded-md bg-background/50 p-3 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto] sm:items-start">
              <div className="min-w-0">
                <h3 className="break-words text-sm font-medium leading-snug">{project.project_name}</h3>
                <p className="mt-1 break-words text-xs text-muted-foreground">{project.requesting_area}{project.location ? ' · ' + project.location : ''}</p>
                <p className="mt-1 text-xs text-muted-foreground">Borrador · actualizado {formatDate(project.updated_at)}</p>
                {sharedProjectHref('engineering',project.id)?<a href={sharedProjectHref('engineering',project.id)??undefined}
                  aria-label={'Ver en cartera: '+project.project_name}
                  className="mt-1 inline-flex min-h-10 items-center gap-1 rounded-md px-1 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary">
                  Ver en cartera <ArrowRight aria-hidden="true" className="size-3.5"/>
                </a>:null}
              </div>
              <div className="min-w-0 space-y-2">
                <div className="space-y-1" role="group" aria-label="Último avance físico">
                  <p className="text-xs font-medium tabular-nums text-foreground">{progressLabel(project.id)}</p>
                  {recordedProgress(value) ? <div role="meter" aria-label="Avance físico registrado" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={progressLabel(project.id)} className="h-1.5 w-full max-w-48 overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-secondary" style={{width: value + '%'}}/>
                  </div> : null}
                </div>
                <p className="break-words text-xs text-muted-foreground">{project.target_date ? 'Fecha objetivo: ' + formatDate(project.target_date,true) : 'Sin fecha objetivo'} · {hasSource ? 'Con referencia de origen' : 'Sin referencia de origen'}</p>
              </div>
              <Button type="button" size="sm" variant="ghost" className="h-11 justify-self-start bg-muted/80 sm:justify-self-end" aria-label={action+': '+project.project_name} onClick={() => edit(project)}>
                {action} <ArrowRight aria-hidden="true"/>
              </Button>
            </li>;
            })}
          </ul> : <p className="rounded-lg bg-muted/45 p-4 text-sm text-muted-foreground">{projects.length ? 'No hay fichas para esta búsqueda o filtro.' : 'Aún no hay fichas de proyecto. Registra la primera con su antecedente de origen.'}</p>}
        </section>
      </> : null}

      <CanonicalWorkbookReview />
      <SharedProjectPortfolio />

      {data ? (
        <section id="project-intake-form" aria-labelledby="engineering-intake-title" className="max-w-3xl">
          <form onSubmit={save} className="space-y-4 rounded-xl bg-card p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 ref={intakeHeading} id="engineering-intake-title" tabIndex={-1} className="scroll-mt-20 font-heading text-base font-medium focus-visible:outline-2 focus-visible:outline-primary">{editingId ? 'Continuar ficha' : 'Iniciar ficha de proyecto'}</h2>
                <p className="mt-1 text-sm text-muted-foreground">Completa lo conocido. Los datos faltantes se pueden agregar después.</p>
              </div>
              {editingId ? <Button type="button" variant="ghost" size="sm" onClick={resetForm}>Cancelar</Button> : null}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className={labelClass}>
                Nombre del proyecto *
                <input className={fieldClass} required maxLength={160} value={form.project_name} onChange={event => change('project_name', event.target.value)} placeholder="Nombre utilizado por el equipo" />
              </label>
              <label className={labelClass}>
                Área solicitante *
                <input className={fieldClass} required maxLength={100} value={form.requesting_area} onChange={event => change('requesting_area', event.target.value)} placeholder="Área que origina la necesidad" />
              </label>
              <label className={labelClass}>
                Ubicación o instalación
                <input className={fieldClass} maxLength={200} value={form.location} onChange={event => change('location', event.target.value)} placeholder="Mina, planta, sector o instalación" />
              </label>
              <label className={labelClass}>
                Fecha objetivo
                <input ref={targetDateField} className={fieldClass + " scroll-mt-20"} type="date" value={form.target_date} onChange={event => change('target_date', event.target.value)} />
              </label>
            </div>

            <label className={labelClass}>
              Necesidad o problema *
              <textarea className={fieldClass + ' min-h-24 resize-y'} required maxLength={2500} value={form.need_summary} onChange={event => change('need_summary', event.target.value)} placeholder="¿Qué se necesita resolver y por qué?" />
              <span className="text-xs font-normal text-muted-foreground">Describe el antecedente conocido; la prioridad y la aprobación se revisan después.</span>
            </label>

            <label className={labelClass}>
              Objetivo o resultado esperado
              <textarea className={fieldClass + ' min-h-20 resize-y'} maxLength={1500} value={form.objective} onChange={event => change('objective', event.target.value)} placeholder="¿Qué debería quedar resuelto?" />
            </label>

            <label className={labelClass}>
              Fuente o antecedente
              <input ref={sourceField} className={fieldClass + " scroll-mt-20"} maxLength={1000} value={form.source_reference} onChange={event => change('source_reference', event.target.value)} placeholder="Documento, correo, reunión o referencia" />
            </label>

            {saveError ? <p role="alert" className="text-sm text-destructive">{saveError}</p> : null}
            {saved ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">Borrador guardado.</p> : null}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Button type="submit" disabled={saving}>{saving ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Guardar borrador'}</Button>
              {!editingId && Object.values(form).some(Boolean) ? <Button type="button" variant="outline" onClick={resetForm}>Limpiar</Button> : null}
            </div>
          </form>

        </section>
      ) : null}

      {data ? (
        <details className="rounded-xl bg-muted/45 px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">Asistente técnico y Manual de Carreteras</summary>
          <div className="pt-4">
            <MopEngineeringAssistant />
          </div>
        </details>
      ) : null}
    </main>
  );
}
