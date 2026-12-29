'use client';

import Link from 'next/link';
import useSWR from 'swr';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

type Row = {
  id: string;
  workOrderNumber: string | null;
  title: string | null;
  workType: string | null;
  closedAt: string | null;
  blockers: string[];
  readyToFinalize: boolean;
  href: string;
};
type Payload = { canReview: boolean; rows: Row[]; summary: { pending: number; readyToFinalize: number } };

const fetcher = async (url: string): Promise<Payload> => {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'No se pudo cargar la bandeja de conciliación.');
  return data;
};
const date = (value: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('es-CL', { timeZone: 'America/Santiago' }) : 'Sin fecha';

export function TechnicalCloseReconciliationQueue() {
  const { data, error, isLoading, mutate } = useSWR<Payload>('/api/maintenance/technical-close-reconciliation-queue', fetcher);
  return <div className="mx-auto w-full max-w-6xl space-y-5 p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <Link href="/dashboard/mantenimiento" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"><ArrowLeft className="h-3.5 w-3.5" />Mantenimiento</Link>
        <h1 className="mt-1 text-xl font-semibold">Conciliación de OT cerradas</h1>
        <p className="text-sm text-muted-foreground">Cola de cierres técnicos pendientes de conciliar. La fuente de verdad es MOTIL; Laudus queda solo como contraste externo.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline"><Link href="/dashboard/mantenimiento/ordenes-trabajo/imputacion">Imputación de centros de costo</Link></Button>
        <Button type="button" variant="outline" onClick={() => void mutate()}>Actualizar</Button>
      </div>
    </div>

    {isLoading ? <p role="status" className="text-sm text-muted-foreground">Cargando bandeja de conciliación…</p> : null}
    {error ? <Card><CardContent className="pt-6 text-sm text-destructive" role="alert">{error.message} <Button className="ml-2" size="sm" variant="outline" onClick={() => void mutate()}>Reintentar</Button></CardContent></Card> : null}

    {data ? <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Card className="shadow-none"><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">OT pendientes de conciliar</CardTitle></CardHeader><CardContent className="text-2xl font-semibold">{data.summary.pending}</CardContent></Card>
        <Card className="shadow-none"><CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Listas para consolidar costo</CardTitle></CardHeader><CardContent className="text-2xl font-semibold">{data.summary.readyToFinalize}</CardContent></Card>
      </div>

      {data.rows.length === 0 ? <Card><CardContent className="pt-6 text-sm text-muted-foreground">No hay cierres técnicos pendientes de conciliación.</CardContent></Card> : (
        <div className="space-y-3">
          {data.rows.map(row => <Card key={row.id} className="shadow-none">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-5">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={row.href} className="font-medium underline-offset-4 hover:underline">{row.workOrderNumber || row.id.slice(0, 8)}</Link>
                  <span className="text-sm text-muted-foreground">{row.title || ''}</span>
                  <Badge variant="outline">{row.workType || 'OT'}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">Cerrada: {date(row.closedAt)}</p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {row.blockers.length ? row.blockers.map(b => <Badge key={b} variant="secondary">{b}</Badge>) : <Badge>Listo para consolidar costo</Badge>}
                </div>
              </div>
              <Button asChild variant={row.readyToFinalize ? 'default' : 'outline'}>
                <Link href={row.href}>Abrir conciliación <ArrowRight className="ml-1 h-4 w-4" /></Link>
              </Button>
            </CardContent>
          </Card>)}
        </div>
      )}
    </> : null}
  </div>;
}
