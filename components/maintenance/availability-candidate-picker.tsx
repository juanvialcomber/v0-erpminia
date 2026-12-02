'use client';

import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { parseAvailabilityCandidateQuery } from '@/lib/maintenance/availability-candidate-search.mjs';

type Candidate = {
  id: string;
  asset_code: string | null;
  name: string | null;
  license_plate: string | null;
  location: string | null;
  asset_type: string | null;
  validation_status: string | null;
};
type SearchResult = { candidates: Candidate[]; truncated: boolean };
type Target = { rowId: string; sourceId: string; rowHash: string; revision: string };
type Props = { reportedName: string; mine: string; target?: Target; canConfirmIdentity?: boolean; onDecision?: (message: string) => void };

export function AvailabilityCandidatePicker({ reportedName, mine, target, canConfirmIdentity = false, onDecision }: Props) {
  const group = useId();
  const [query, setQuery] = useState(reportedName);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [finished, setFinished] = useState(false);
  const busy = useRef(false);
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const validQuery = parseAvailabilityCandidateQuery(query);
  const canConfirm = canConfirmIdentity && !!target;
  const canSubmit = canConfirm && !!selected && reason.trim().length >= 10 && reason.trim().length <= 500 && !loading && !saving && !finished;

  async function search() {
    if (!validQuery || loading || busy.current || finished) return;
    setLoading(true);
    setError('');
    setResult(null);
    setSelected('');
    try {
      const response = await fetch(`/api/maintenance/availability/review/candidates?q=${encodeURIComponent(validQuery)}`, { cache: 'no-store' });
      if (response.status === 401 || response.status === 403) throw new Error('No tienes acceso a Mantenimiento Operacional.');
      if (!response.ok) throw new Error('No fue posible consultar el maestro de equipos.');
      const data: SearchResult = await response.json();
      if (!Array.isArray(data.candidates)) throw new Error('Respuesta del maestro no válida.');
      setResult(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No fue posible consultar el maestro de equipos.');
    } finally {
      setLoading(false);
    }
  }

  async function confirm() {
    if (!canSubmit || !target || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const decision = { ...target, assetId: selected, reason: reason.trim() };
      const key = JSON.stringify(decision);
      const requestId = pending.current?.key === key ? pending.current.requestId : crypto.randomUUID();
      pending.current = { key, requestId };
      const response = await fetch('/api/maintenance/availability/review/reconcile', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...decision, requestId }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409) {
        setFinished(true);
        const message = 'La evidencia cambió. Revisa nuevamente el corte antes de confirmar.';
        setError(message);
        onDecision?.(message);
        return;
      }
      if (!response.ok || typeof data?.receipt?.decisionId !== 'string') {
        throw new Error(typeof data?.error === 'string' ? data.error : 'No se pudo comprobar la decisión. Reintenta sin cambiar la selección.');
      }
      setFinished(true);
      onDecision?.('Identidad confirmada. El estado y la ubicación siguen sujetos a revisión.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo comprobar la decisión. Reintenta la misma solicitud.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <details className="mt-2 rounded-md border p-2">
      <summary className="cursor-pointer font-medium text-primary">Buscar candidatos</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">Faena reportada: {mine}. Los resultados no confirman la identidad ni cambian la disponibilidad.</p>
        <label className="grid gap-1 text-sm">
          Código, patente o nombre
          <input type="search" maxLength={120} disabled={loading || saving || finished} value={query}
            onChange={event => { setQuery(event.target.value); setResult(null); setSelected(''); setError(''); }}
            className="min-w-0 w-full rounded-md border bg-background px-2 py-2" />
        </label>
        {!validQuery && <p className="text-xs text-muted-foreground">Usa entre 2 y 80 caracteres: letras, números, espacios o guiones.</p>}
        <Button type="button" size="sm" variant="outline" disabled={!validQuery || loading || saving || finished} onClick={() => void search()}>
          {loading ? 'Buscando…' : 'Buscar'}
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && (
          <fieldset className="space-y-2" disabled={loading || saving || finished}>
            <legend className="text-sm font-medium">Candidatos del maestro</legend>
            {result.candidates.length === 0 && <p className="text-muted-foreground">No se encontraron coincidencias.</p>}
            {result.truncated && <p className="text-muted-foreground">Primeros 20 resultados. Refina la búsqueda para ver otros candidatos.</p>}
            {result.candidates.map(candidate => (
              <label key={candidate.id} className="flex items-start gap-2 rounded-md border p-2">
                <input type="radio" name={group} checked={selected === candidate.id} onChange={() => setSelected(candidate.id)} className="mt-1" />
                <span className="min-w-0 break-words">
                  <span className="block font-medium">{candidate.name || 'Equipo sin nombre'} · {candidate.asset_code || 'Sin código'}</span>
                  <span className="block text-xs text-muted-foreground">{[candidate.license_plate, candidate.location || 'Sin ubicación', candidate.asset_type, candidate.validation_status].filter(Boolean).join(' · ')}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {selected && !finished && <p role="status" className="text-xs text-muted-foreground">Candidato seleccionado para revisión. No se ha guardado ningún cambio.</p>}
        {canConfirm && (
          <label className="grid gap-1 text-sm">
            Motivo de la identificación
            <textarea rows={2} maxLength={500} disabled={saving || finished} value={reason}
              onChange={event => setReason(event.target.value)}
              className="min-w-0 w-full rounded-md border bg-background px-2 py-2" />
          </label>
        )}
        <Button type="button" size="sm" disabled={!canSubmit} onClick={() => void confirm()}>
          {saving ? 'Confirmando…' : 'Confirmar identidad'}
        </Button>
        <p className="text-xs text-muted-foreground">{!canConfirm
          ? 'Confirmación no disponible para esta revisión.'
          : 'Confirma únicamente la identidad del equipo. No aprueba su estado operativo ni su ubicación.'}</p>
      </div>
    </details>
  );
}
