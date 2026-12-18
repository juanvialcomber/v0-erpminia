'use client';
import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  CheckCircle2, AlertCircle, Clock, CircleDot,
  ChevronDown, ChevronUp, Download, Eye, Send, Loader2,
} from 'lucide-react';
import { firstReviewDocuments, matchesEeccQueueFilters, type EeccQueueFilters } from '@/lib/eecc-review-queue.mjs';
import { cn } from '@/lib/utils';
import { EeccPdfPreview } from '@/components/prevention/eecc-pdf-preview';
// Tipos
interface DocSlot {
  id: string;
  slot_index: number;
  documento_nombre: string;
  file_name: string | null;
  file_path: string | null;
  file_size_bytes: number | null;
  uploaded_at: string | null;
  l1_status: 'cumple' | 'no_cumple' | null;
  l1_observaciones: string | null;
  l1_reviewed_at: string | null;
  l2_status: 'cumple' | 'no_cumple' | null;
  l2_observaciones: string | null;
  l2_reviewed_at: string | null;
}
interface Carpeta {
  id: string;
  empresa_nombre: string;
  empresa_rut: string | null;
  contacto_email: string;
  status: string;
  revisor_l1_nombre: string | null;
  revisor_l1_status: 'cumple' | 'no_cumple' | null;
  revisor_l1_fecha: string | null;
  revisor_l2_nombre: string | null;
  revisor_l2_status: 'cumple' | 'no_cumple' | null;
  revisor_l2_fecha: string | null;
  compliance_period: string | null;
  submitted_at: string | null;
  created_at: string;
  carpeta_documentos: DocSlot[];
}
// Ayudantes
function formatPeriodLabel(dateValue?: string | null) {
  if (!dateValue) return null;
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('es-CL', { month: 'short', year: 'numeric' });
}

const STATUS_CONFIG: Record<string, { label: string; icon: React.ReactNode; className: string }> = {
  pendiente:  { label: 'Pendiente',  icon: <Clock className="h-3 w-3" />,  className: 'bg-orange-500/10 text-orange-500 border-orange-500/20' },
  en_revision_l1:  { label: 'Revisión Nivel 1',  icon: <CircleDot className="h-3 w-3" />,  className: 'bg-blue-500/10 text-blue-500 border-blue-500/20' },
  en_revision_l2:  { label: 'Revisión Nivel 2',  icon: <CircleDot className="h-3 w-3" />,  className: 'bg-purple-500/10 text-purple-500 border-purple-500/20' },
  aprobado:  { label: 'Documentos aprobados',  icon: <CheckCircle2 className="h-3 w-3" />, className: 'bg-green-500/10 text-green-500 border-green-500/20' },
  rechazado:  { label: 'Rechazado',  icon: <AlertCircle className="h-3 w-3" />, className: 'bg-red-500/10 text-red-500 border-red-500/20' },
};
function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.pendiente;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border', cfg.className)}>
      {cfg.icon}{cfg.label}
    </span>
  );
}
// Dos puntos de color para el estado de Revisión L1 y L2 por documento
function ReviewDots({ l1, l2 }: { l1: DocSlot['l1_status']; l2: DocSlot['l2_status'] }) {
  const dotColor = (s: typeof l1) =>
    s === 'cumple' ? 'bg-green-500' : s === 'no_cumple' ? 'bg-red-500' : 'bg-yellow-400/70';
  return (
    <div className="flex items-center gap-1" title={`L1: ${l1 || 'pendiente'} | L2: ${l2 || 'pendiente'}`}>
      <span className={cn('h-2.5 w-2.5 rounded-full', dotColor(l1))} />
      <span className={cn('h-2.5 w-2.5 rounded-full', dotColor(l2))} />
    </div>
  );
}
function documentUrl(carpetaId: string, slotIndex: number) {
  return `/api/carpeta-arranque/${carpetaId}/download?slot=${slotIndex}`;
}

// Modal de Revisión
interface ReviewState {
  slot_index: number;
  status: 'cumple' | 'no_cumple' | null;
  observaciones: string;
  expected_file_path: string;
}
function ReviewModal({
  carpeta,
  level,
  slotIndex,
  readOnly = false,
  onClose,
  onSaved,
}: {
  carpeta: Carpeta;
  level: 1 | 2;
  slotIndex?: number;
  readOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const uploadedDocs = carpeta.carpeta_documentos.filter(d => d.file_name && d.file_path);
  const [activeSlot, setActiveSlot] = useState(() =>
    slotIndex ?? uploadedDocs.find(d => !(level === 1 ? d.l1_status : d.l2_status))?.slot_index ?? uploadedDocs[0]?.slot_index);
  const doc = uploadedDocs.find(d => d.slot_index === activeSlot);
  const source = doc && `${documentUrl(carpeta.id, doc.slot_index)}&version=${encodeURIComponent(doc.uploaded_at ?? 'legacy')}`;

  const [reviews, setReviews] = useState<ReviewState[]>(
    uploadedDocs.map(d => ({
      slot_index: d.slot_index,
      expected_file_path: d.file_path!,
      status: level === 1 ? d.l1_status : d.l2_status,
      observaciones: level === 1 ? d.l1_observaciones || '' : d.l2_observaciones || '',
    }))
  );
  const [dirty, setDirty] = useState<number[]>([]);
  const rev = reviews.find(r => r.slot_index === activeSlot);
  const [requireSecondReview, setRequireSecondReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const setReview = (slotIndex: number, update: Partial<ReviewState>) => {
    setDirty(prev => prev.includes(slotIndex) ? prev : [...prev, slotIndex]);
    setError('');
    setReviews(prev => prev.map(r => r.slot_index === slotIndex ? { ...r, ...update } : r));
  };
  const handleSave = async () => {
    if (readOnly || saving) return;
    const filledReviews = reviews.filter(r => dirty.includes(r.slot_index) && r.status !== null);
    for (const r of filledReviews) {
      if (r.status === 'no_cumple' && !r.observaciones.trim()) {
        setActiveSlot(r.slot_index);
        setError(`El documento ${r.slot_index} requiere una observación al rechazar.`);
        return;
      }
    }
    if (filledReviews.length === 0) {
      setError('Debes revisar al menos un documento');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/carpeta-arranque/${carpeta.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ level, reviews: filledReviews, ...(level === 1 ? { requireSecondReview } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error desconocido');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-3 overflow-hidden p-4 sm:max-w-5xl sm:p-5">
        <DialogHeader className="pr-8">
          <DialogTitle>{readOnly ? 'Vista previa' : level === 1 ? 'Revisión de documentos' : 'Segunda revisión'} · {carpeta.empresa_nombre}</DialogTitle>
          <DialogDescription>
            {readOnly ? 'Consulta el documento sin cambiar su estado.' : 'Elige un documento, revisa la vista previa y guarda tu decisión.'}
          </DialogDescription>
        </DialogHeader>
        {!doc || !rev || !source ? <p role="status" className="text-sm text-muted-foreground">No hay archivos disponibles para revisar.</p> : (
          <div className="grid min-h-0 gap-3 overflow-y-auto md:grid-cols-[minmax(0,2fr)_minmax(220px,1fr)]">
            <div className="min-w-0 space-y-2">
              {!readOnly && uploadedDocs.length > 1 && (
                <label className="block text-sm font-medium">
                  Documento
                  <select aria-label="Documento" value={activeSlot} disabled={saving} onChange={event => { setActiveSlot(Number(event.target.value)); setError(''); }}
                    className="mt-1 block w-full rounded-md border bg-background px-2 py-2 text-sm">
                    {uploadedDocs.map(item => {
                      const status = reviews.find(r => r.slot_index === item.slot_index)?.status;
                      const label = status === 'cumple' ? 'Aprobado' : status === 'no_cumple' ? 'Observado' : 'Pendiente';
                      return <option key={item.id} value={item.slot_index}>{item.slot_index}. {item.documento_nombre} · {label}</option>;
                    })}
                  </select>
                </label>
              )}
              {doc.file_name?.toLowerCase().endsWith('.pdf') ? (
                <EeccPdfPreview key={doc.file_path} source={`${source}&preview=1`} name={doc.documento_nombre} />
              ) : (
                <p className="rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">La vista previa es para PDF. Descarga este archivo para revisarlo.</p>
              )}
            </div>
            <div className="min-w-0 space-y-3 rounded-lg bg-muted/35 p-3">
              <div>
                <p className="break-words text-sm font-semibold">{doc.documento_nombre}</p>
                <p className="break-all text-xs text-muted-foreground">{doc.file_name}</p>
              </div>
              <Button asChild type="button" size="sm" variant="outline">
                <a href={`${source}&download=1`} target="_blank" rel="noopener noreferrer">
                  <Download className="mr-1 h-4 w-4" /> Descargar
                </a>
              </Button>
              {!readOnly && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant={rev.status === 'cumple' ? 'default' : 'outline'}
                      disabled={saving} aria-pressed={rev.status === 'cumple'}
                      onClick={() => setReview(doc.slot_index, { status: 'cumple', observaciones: '' })}>Aprobar</Button>
                    <Button type="button" size="sm" variant={rev.status === 'no_cumple' ? 'destructive' : 'outline'}
                      disabled={saving} aria-pressed={rev.status === 'no_cumple'}
                      onClick={() => setReview(doc.slot_index, { status: 'no_cumple' })}>Rechazar</Button>
                  </div>
                  {rev.status === 'no_cumple' && (
                    <label className="block text-sm font-medium">
                      Observación obligatoria
                      <Textarea value={rev.observaciones} disabled={saving}
                        onChange={e => setReview(doc.slot_index, { observaciones: e.target.value })}
                        placeholder="Por ejemplo: falta la firma" rows={3} className="mt-1 text-sm" />
                    </label>
                  )}
                  {level === 1 && (
                    <details className="text-sm">
                      <summary className="cursor-pointer text-muted-foreground">Opciones de revisión</summary>
                      <div className="mt-2 space-y-2">
                        <label className="flex items-start gap-2">
                          <input type="checkbox" className="mt-1" checked={requireSecondReview} disabled={saving} onChange={event => setRequireSecondReview(event.target.checked)} />
                          Solicitar segunda aprobación
                        </label>
                        <a href="/dashboard/legal/aplicabilidad-eecc" target="_blank" rel="noopener noreferrer"
                          className="text-primary underline underline-offset-4">Ver requisitos aplicables</a>
                      </div>
                    </details>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {error && <p role="alert" className="flex items-center gap-2 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
        <DialogFooter className="shrink-0">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{readOnly ? 'Cerrar' : 'Cancelar'}</Button>
          {!readOnly && <Button type="button" onClick={handleSave} disabled={saving || !dirty.length} className="gap-2">
            {saving ? <><Loader2 className="h-4 w-4 animate-spin" />Guardando…</> : <><Send className="h-4 w-4" />Guardar revisión</>}
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
// Lista principal
export default function CarpetaArranqueList({ status, filters, onReviewSaved }: { status: string; filters?: EeccQueueFilters; onReviewSaved?: () => void }) {
  const [carpetas, setCarpetas] = useState<Carpeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<{ carpeta: Carpeta; level: 1 | 2; slotIndex?: number; readOnly?: boolean } | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetch('/api/carpeta-arranque', { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error('No se pudieron cargar las carpetas');
      const data = await res.json();
      if (!Array.isArray(data.carpetas)) throw new Error('Respuesta de carpetas no válida');
      setCarpetas(data.carpetas);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  const scoped = Boolean(filters?.query?.trim() || filters?.period || filters?.unassignedOnly);
  const filtered = carpetas.filter(c => {
    if (!matchesEeccQueueFilters(c, filters)) return false;
    if (status === 'todas') return true;
    if (status === 'en_revision_l1') return firstReviewDocuments(c).length > 0;
    if (status === 'en-revision') return ['en_revision_l1', 'en_revision_l2'].includes(c.status);
    return c.status === status;
  });
  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 gap-3 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span>Cargando carpetas...</span>
      </div>
    );
  }
  if (loadFailed) {
    return <Card><CardContent className="space-y-3 py-8 text-center">
      <p role="alert" className="text-sm text-muted-foreground">No se pudieron cargar las carpetas.</p>
      <Button type="button" variant="outline" size="sm" onClick={() => void load()}>Reintentar</Button>
    </CardContent></Card>;
  }
  if (filtered.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <p role="status" className="text-muted-foreground">{scoped ? 'No hay carpetas que coincidan con estos filtros en esta pestaña.' : status === 'en_revision_l1' ? 'No hay documentos por revisar.' : 'No hay carpetas en este estado.'}</p>
        </CardContent>
      </Card>
    );
  }
  return (
    <>
      {scoped ? <p role="status" className="text-sm text-muted-foreground">
        {filtered.length} {filtered.length === 1 ? 'carpeta coincide' : 'carpetas coinciden'} en esta pestaña.
      </p> : null}
      <div className="space-y-3">
        {filtered.map(carpeta => {
          const docs = carpeta.carpeta_documentos || [];
          const uploadedDocs = docs.filter(d => d.file_name);
          const hasReviewableFiles = docs.some(d => d.file_name && d.file_path);
          const isExpanded = expanded === carpeta.id;
          const totalDocs = docs.length;
          return (
            <Card key={carpeta.id} className="overflow-hidden">
              <CardContent className="p-0">
                {/* Header row */}
                <div className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-3 flex-wrap">
                      <h3 className="break-words font-semibold text-base">{carpeta.empresa_nombre}</h3>
                      {carpeta.status === 'pendiente' && !hasReviewableFiles ? <Badge variant="outline">Sin archivos</Badge> : <StatusBadge status={carpeta.status} />}
                    </div>
                    <div className="flex items-center gap-4 mt-1 flex-wrap">
                      {carpeta.empresa_rut && (
                        <span className="text-xs text-muted-foreground">RUT: {carpeta.empresa_rut}</span>
                      )}
                      <span className="break-all text-xs text-muted-foreground">{carpeta.contacto_email}</span>
                      <span className="text-xs text-muted-foreground">
                        Creada: {new Date(carpeta.created_at).toLocaleDateString('es-CL')}
                      </span>
                      <span className="text-xs text-primary/90">
                        {carpeta.compliance_period ? `Período: ${formatPeriodLabel(`${carpeta.compliance_period.slice(0, 10)}T12:00:00-03:00`)}` : 'Sin período asignado'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Ocultar' : 'Ver'} documentos de ${carpeta.empresa_nombre}`}
                    aria-controls={isExpanded ? `eecc-docs-${carpeta.id}` : undefined}
                    onClick={() => setExpanded(isExpanded ? null : carpeta.id)}
                    className="flex-shrink-0 p-1.5 rounded-md hover:bg-muted transition-colors"
                  >
                    {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </button>
                </div>
                {/* Progress + reviewer dots */}
                <div className="px-4 pb-3 space-y-3">
                  {/* Doc progress bar */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Documentos cargados</span>
                      <span className="font-semibold tabular-nums">{uploadedDocs.length}/{totalDocs}</span>
                    </div>
                    <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all"
                        style={{ width: `${totalDocs ? (uploadedDocs.length / totalDocs) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                  {/* L1 / L2 reviewer status */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex items-center gap-2 p-2 bg-muted/50 rounded-lg">
                      <span className={cn(
                        'h-2.5 w-2.5 rounded-full flex-shrink-0',
                        carpeta.revisor_l1_status === 'cumple' && 'bg-green-500',
                        carpeta.revisor_l1_status === 'no_cumple' && 'bg-red-500',
                        !carpeta.revisor_l1_status && 'bg-yellow-400/70',
                      )} />
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">
                          {carpeta.revisor_l1_nombre || 'Sin asignar'} - L1
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {carpeta.revisor_l1_status === 'cumple' ? 'Cumple' :
                           carpeta.revisor_l1_status === 'no_cumple' ? 'No Cumple' : 'Pendiente'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 p-2 bg-muted/50 rounded-lg">
                      <span className={cn(
                        'h-2.5 w-2.5 rounded-full flex-shrink-0',
                        carpeta.revisor_l2_status === 'cumple' && 'bg-green-500',
                        carpeta.revisor_l2_status === 'no_cumple' && 'bg-red-500',
                        !carpeta.revisor_l2_status && 'bg-yellow-400/70',
                      )} />
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">
                          {carpeta.revisor_l2_nombre || 'Sin asignar'} - L2
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {carpeta.revisor_l2_status === 'cumple' ? 'Cumple' :
                           carpeta.revisor_l2_status === 'no_cumple' ? 'No Cumple' : 'Pendiente'}
                        </p>
                      </div>
                    </div>
                  </div>
                  {carpeta.status === 'pendiente' && !hasReviewableFiles && (
                    <p className="text-xs text-muted-foreground">Esperando documentos de la contratista. Sin archivos enviados, Legal no puede aprobar ni rechazar.</p>
                  )}
                  {/* Action buttons */}
                  <div className="flex gap-2 flex-wrap">
                    {carpeta.status === 'en_revision_l1' && (
                      <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={() => setReviewing({ carpeta, level: 1 })}>
                        <Eye className="h-3.5 w-3.5" />Revisar documentos
                      </Button>
                    )}
                    {carpeta.status === 'en_revision_l2' && (
                      <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={() => setReviewing({ carpeta, level: 2 })}>
                        <CircleDot className="h-3.5 w-3.5" />Revisar (L2)
                      </Button>
                    )}
                  </div>
                </div>
                {/* Expanded: document grid */}
                {isExpanded && (
                  <div id={`eecc-docs-${carpeta.id}`} className="border-t mx-0 px-4 pb-4 pt-3 space-y-1.5">
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Documentos</p>
                    {[...docs]
                      .sort((a, b) => a.slot_index - b.slot_index)
                      .map(doc => (
                        <div key={doc.slot_index} className={cn(
                          'flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm sm:flex-nowrap',
                          !doc.file_name && 'bg-muted/30 border-dashed',
                          doc.file_name && 'border-border',
                        )}>
                          <div className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-auto">
                            <ReviewDots l1={doc.l1_status} l2={doc.l2_status} />
                            <span className="text-xs text-muted-foreground flex-shrink-0 tabular-nums w-5">{doc.slot_index}.</span>
                            <div className="min-w-0">
                              <p className="break-words text-xs font-medium leading-tight">{doc.documento_nombre}</p>
                              {doc.file_name && (
                                <p className="text-xs text-muted-foreground truncate">{doc.file_name}</p>
                              )}
                              {formatPeriodLabel(doc.uploaded_at) && (
                                <p className="text-xs text-primary/80 mt-0.5">
                                  Período: {formatPeriodLabel(doc.uploaded_at)}
                                </p>
                              )}
                              {/* Show observations if any */}
                              {doc.l1_observaciones && (
                                <p className="text-xs text-red-500 mt-0.5">L1: {doc.l1_observaciones}</p>
                              )}
                              {doc.l2_observaciones && (
                                <p className="text-xs text-red-500 mt-0.5">L2: {doc.l2_observaciones}</p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            {doc.file_name ? (
                              <Badge variant="secondary" className="text-xs">Cargado</Badge>
                            ) : (
                              <Badge variant="outline" className="text-xs text-muted-foreground">Pendiente</Badge>
                            )}
                            {doc.file_name && doc.file_path && (
                              <Button size="sm" variant="outline" onClick={() => setReviewing({
                                carpeta, level: carpeta.status === 'en_revision_l2' ? 2 : 1, slotIndex: doc.slot_index,
                                readOnly: !['pendiente', 'en_revision_l1', 'en_revision_l2'].includes(carpeta.status),
                              })}>Vista previa</Button>
                            )}
                            {doc.file_path && (
                              <a
                                className="text-muted-foreground hover:text-primary transition-colors"
                                aria-label={`Descargar ${doc.documento_nombre}`}
                                href={`${documentUrl(carpeta.id, doc.slot_index)}&download=1`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
      {reviewing && (
        <ReviewModal
          carpeta={reviewing.carpeta}
          level={reviewing.level}
          slotIndex={reviewing.slotIndex}
          readOnly={reviewing.readOnly}
          onClose={() => setReviewing(null)}
          onSaved={() => { setReviewing(null); void load(); onReviewSaved?.(); }}
        />
      )}
    </>
  );
}
