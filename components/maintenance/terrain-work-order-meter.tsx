'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { terrainMeterPatch } from '@/lib/maintenance/work-order-terrain-input.mjs';

export function TerrainWorkOrderMeter({ workOrderId, initialEntry, initialExit, onSaved }: {
  workOrderId: string; initialEntry?: number | string | null; initialExit?: number | string | null;
  onSaved: () => void | Promise<unknown>;
}) {
  const [entry, setEntry] = useState<string | null>(null);
  const [exit, setExit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string; field?: 'entry' | 'exit' } | null>(null);
  const inputValue = entry ?? String(initialEntry ?? '');
  const outputValue = exit ?? String(initialExit ?? '');
  async function save() {
    const patch = terrainMeterPatch(inputValue, outputValue, initialEntry, initialExit);
    if (!patch.ok) { setFeedback({ error: true, message: patch.error, field: patch.field }); return; }
    if (patch.data.meter_reading === undefined && patch.data.meter_exit_reading === undefined) {
      setFeedback({ error: false, message: 'Sin cambios en las lecturas.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/maintenance/work-orders/${workOrderId}`, {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch.data),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'No se pudieron guardar los horómetros.');
      await onSaved();
      setEntry(null);
      setExit(null);
      setFeedback({ error: false, message: 'Lecturas guardadas.' });
    } catch (cause) {
      setFeedback({ error: true, message: cause instanceof Error ? cause.message : 'No se pudieron guardar las lecturas.' });
    } finally { setBusy(false); }
  }

  return <section className="mx-auto w-full max-w-xl space-y-3 rounded-lg border p-4" aria-label="Horómetros de intervención">
    <p className="font-semibold">Horómetros de intervención</p>
    <p className="text-sm text-muted-foreground">Registra la lectura del equipo. Puedes guardar la entrada ahora y completar la salida después.</p>
    <div className="grid grid-cols-2 gap-3">
      <label className="space-y-1 text-sm"><span>Entrada (h)</span><input inputMode="decimal" disabled={busy} aria-invalid={feedback?.field === 'entry'} value={inputValue} onChange={(e) => setEntry(e.target.value)} className="block h-11 w-full rounded-md border bg-background px-3" /></label>
      <label className="space-y-1 text-sm"><span>Salida (h)</span><input inputMode="decimal" disabled={busy} aria-invalid={feedback?.field === 'exit'} value={outputValue} onChange={(e) => setExit(e.target.value)} className="block h-11 w-full rounded-md border bg-background px-3" /></label>
    </div>
    <Button type="button" disabled={busy || (entry === null && exit === null)} onClick={() => void save()}>Guardar horómetros</Button>
    {feedback ? <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'text-sm text-destructive' : 'text-sm'}>{feedback.message}</p> : null}
  </section>;
}
