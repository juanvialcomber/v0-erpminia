'use client';

import { useId, useState } from 'react';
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

export function AvailabilityCandidatePicker({ reportedName, mine }: { reportedName: string; mine: string }) {
  const group = useId();
  const [query, setQuery] = useState(reportedName);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const validQuery = parseAvailabilityCandidateQuery(query);

  async function search() {
    if (!validQuery || loading) return;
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

  return (
    <details className="mt-2 rounded-md border p-2">
      <summary className="cursor-pointer font-medium text-primary">Buscar candidatos</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">Faena reportada: {mine}. Los resultados no confirman la identidad ni cambian la disponibilidad.</p>
        <label className="grid gap-1 text-sm">
          Código, patente o nombre
          <input type="search" maxLength={120} disabled={loading} value={query}
            onChange={event => { setQuery(event.target.value); setResult(null); setSelected(''); setError(''); }}
            className="min-w-0 w-full rounded-md border bg-background px-2 py-2" />
        </label>
        {!validQuery && <p className="text-xs text-muted-foreground">Usa entre 2 y 80 caracteres: letras, números, espacios o guiones.</p>}
        <Button type="button" size="sm" variant="outline" disabled={!validQuery || loading} onClick={() => void search()}>
          {loading ? 'Buscando…' : 'Buscar'}
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && (
          <fieldset className="space-y-2" disabled={loading}>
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
        {selected && <p role="status" className="text-xs text-muted-foreground">Candidato seleccionado para revisión. No se ha guardado ningún cambio.</p>}
        <Button type="button" size="sm" disabled>Confirmar conciliación</Button>
        <p className="text-xs text-muted-foreground">Confirmación no habilitada. Requiere certificar permisos y control de concurrencia.</p>
      </div>
    </details>
  );
}
