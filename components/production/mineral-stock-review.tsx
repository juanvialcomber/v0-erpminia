'use client';

import { useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { parseMineralStockReview } from '@/lib/production/mineral-stock-review';

type Review = ReturnType<typeof parseMineralStockReview>;
const endpoint = '/api/produccion/import/mineral-stock-review';
const format = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });
const number = (value: number | null) => value === null ? 'Sin dato' : format.format(value);
const date = (value: string) => value.split('-').reverse().join('/');
const statusLabel = { matched: 'Cuadra', difference: 'Diferencia', incomplete: 'Sin base' } as const;

async function permissions(url: string): Promise<{ canReview: boolean }> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('No se pudo verificar el permiso de revisión.');
  return response.json();
}

export function MineralStockReview() {
  const { data, error } = useSWR(endpoint, permissions, { revalidateOnFocus: false });
  const [review, setReview] = useState<Review | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !file) return;
    setBusy(true);
    setReview(null);
    setFailure('');
    try {
      const form = new FormData();
      form.set('file', file);
      const response = await fetch(endpoint, { method: 'POST', body: form });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload) throw new Error(payload?.error || 'No se pudo revisar el Excel.');
      setReview(payload as Review);
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : 'No se pudo revisar el Excel.');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="text-sm text-muted-foreground">No se pudo habilitar la revisión de stock.</p>;
  if (!data?.canReview) return null;

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4" aria-labelledby="mineral-stock-heading">
      <div>
        <h2 id="mineral-stock-heading" className="font-semibold">Cierre diario de stock mineral</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Compara el saldo del Excel de Planificación con el que calcula MOTIL. Esta revisión no publica datos ni reemplaza el registro de Planta.
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm space-y-2">
          <Label htmlFor="mineral-stock-source">Excel «Nueva stock al …»</Label>
          <Input id="mineral-stock-source" type="file" accept=".xlsx" disabled={busy} onChange={event => {
            setFile(event.target.files?.[0] ?? null);
            setReview(null);
            setFailure('');
          }} />
        </div>
        <Button type="submit" disabled={!file || busy}>{busy ? 'Revisando…' : 'Revisar cierre'}</Button>
      </form>
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {review && <div className="space-y-3">
        <p role="status" className="text-sm"><strong>Corte del archivo: {date(review.cutoff)}.</strong>{' '}
          {review.days.filter(day => day.status === 'matched').length} de {review.days.length} días cuadran.</p>
        <p className="break-words text-xs text-muted-foreground">{review.sourceFile} · Hoja {review.sheetName}. No se incluyen días posteriores al corte.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[56rem] text-left text-sm">
          <caption className="sr-only">Saldos diarios en toneladas según el Excel de stock</caption>
          <thead><tr className="border-b">{['Día', 'Saldo inicial', 'Peumo', 'Don Jaime', 'Transportado total', 'Consumo', 'Saldo Excel', 'Saldo MOTIL', 'Diferencia', 'Estado'].map(label =>
            <th key={label} scope="col" className="p-2 font-medium">{label}</th>)}</tr></thead>
          <tbody>{review.days.map(day => <tr key={day.date} className="border-b">
            <th scope="row" className="whitespace-nowrap p-2 font-medium">{date(day.date)}</th>
            <td className="p-2">{number(day.opening)}</td>
            {(['peumo', 'donJaime', 'transported', 'consumptionDelta', 'reported'] as const).map(key =>
              <td key={key} className="p-2" title={`Celda ${day.column}${review.references[key]}`}>
                {number(key === 'consumptionDelta' && day[key] !== null ? Math.abs(day[key]) : day[key])}
              </td>)}
            <td className="p-2">{number(day.calculated)}</td><td className="p-2">{number(day.difference)}</td>
            <td className="whitespace-nowrap p-2 font-medium">{statusLabel[day.status]}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="text-xs text-muted-foreground">Saldo MOTIL = saldo inicial + transporte total − consumo. Si falta un dato o no cuadra el cierre, no se arrastra un saldo como validado.</p>
      </div>}
    </section>
  );
}
