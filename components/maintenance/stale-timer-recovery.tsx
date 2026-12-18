'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';

export function StaleTimerRecovery({ orderId, timerStartedAt, onRecovered }: {
  orderId: string; timerStartedAt: string; onRecovered: () => void | Promise<unknown>;
}) {
  const [stopped, setStopped] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function recover() {
    const stop = new Date(stopped), now = Date.now();
    if (!stopped || !Number.isFinite(stop.getTime()) || stop.getTime() < Date.parse(timerStartedAt) || stop.getTime() > now || reason.trim().length < 5) {
      setError('Confirma una hora real entre el inicio y ahora, y escribe el motivo.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/maintenance/work-orders/${orderId}/timer`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'recover_stale', expectedStart: timerStartedAt, stoppedAt: stop.toISOString(), notes: reason.trim() }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'No se pudo corregir el cronómetro.');
      await onRecovered();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo confirmar la pausa.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3 rounded-md border border-destructive/40 p-3">
    <p className="text-sm font-semibold">Confirma cuándo se detuvo realmente el trabajo</p>
    <p className="text-xs text-muted-foreground">Registra la hora según tu dispositivo. Se conservará el tiempo hasta esa pausa, no se cerrará la OT ni se iniciará otra. Si no conoces la hora, consúltala antes de guardar.</p>
    <label className="block space-y-1 text-sm"><span>Fecha y hora real de pausa</span>
      <input type="datetime-local" value={stopped} onChange={(e) => setStopped(e.target.value)} className="block h-11 w-full rounded-md border bg-background px-3" />
    </label>
    <label className="block space-y-1 text-sm"><span>Motivo de la corrección</span>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} className="block w-full rounded-md border bg-background p-2" />
    </label>
    <Button type="button" onClick={() => void recover()} disabled={busy || !stopped || reason.trim().length < 5} className="w-full">Confirmar pausa real</Button>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
  </div>;
}
