'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Plus, Upload } from 'lucide-react';
import useSWR from 'swr';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CorrectiveActionCard } from '@/components/sostenibilidad/corrective-action-card';
import { CorrectiveActionModal } from '@/components/sostenibilidad/corrective-action-modal';
import type { CorrectiveActionRecord } from '@/components/sostenibilidad/nonconformance-types';

import { effectiveActionDay, isActionOverdue, isRecordedClosure, summarizeCorrectiveRows, validActionDay } from '@/lib/hse/corrective-action-summary.mjs';

const fetcher = async (url: string) => {
  const response = await fetch(url, {cache:'no-store'});
  const json = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(json?.data)) throw new Error(json?.error || 'No se pudo verificar la lista de acciones.');
  return json;
};

export function CorrectiveActionsPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const searchParams = useSearchParams();
  const ncId = searchParams.get('ncId');

  const { data: actions, error, isLoading, mutate } = useSWR(
    ncId ? `/api/sostenibilidad/corrective-actions?ncId=${encodeURIComponent(ncId)}` : '/api/sostenibilidad/corrective-actions',
    fetcher
  );

  const actionList: CorrectiveActionRecord[] = !error && Array.isArray(actions?.data) ? actions.data : [];
  const sourceComplete = !isLoading && !error && actions?.complete===true;
  const day = effectiveActionDay();
  const summary = summarizeCorrectiveRows(actionList,day);

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-3xl font-bold">Acciones correctivas</h1>
          <p className="text-muted-foreground">Seguimiento y gestion de planes correctivos</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href="/dashboard/sostenibilidad/prevencion-riesgos/acciones-correctivas/importar">
              <Upload className="mr-2 h-4 w-4" />
              Importar Excel
            </Link>
          </Button>
          <Button onClick={() => setModalOpen(true)} className="bg-primary" variant="default" disabled={!ncId}>
            <Plus className="mr-2 h-4 w-4" />
            {ncId ? 'Nueva acción' : 'Selecciona una NC'}
          </Button>
        </div>
      </div>

      <Card className="border-border">
        <CardContent className="space-y-2 pt-6 text-sm text-muted-foreground">
          {!ncId ? (
            <>
              <p>Crea acciones correctivas desde una no conformidad seleccionada para mantener el vinculo con su hallazgo.</p>
              <p>
                Abre esta vista desde una NC o agrega <code>?ncId=...</code> a la URL para trabajar sobre un caso especifico.
              </p>
            </>
          ) : (
            <p>
              Trabajando sobre la no conformidad <span className="font-mono font-medium text-foreground">{ncId}</span>.
            </p>
          )}
        </CardContent>
      </Card>

      {error ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border p-4 text-sm">
        <p>{error.message}</p><Button type="button" variant="outline" onClick={() => void mutate()}>Reintentar</Button>
      </div> : null}
      {actions?.complete===false && !error ? <p role="status" className="text-sm text-muted-foreground">Lista parcial. No se publican totales para un conjunto incompleto.</p> : null}
      {!isLoading && sourceComplete && actionList.length===0 ? <p className="text-sm text-muted-foreground">No hay acciones registradas para esta selección.</p> : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">En progreso</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{sourceComplete ? summary.inProgress : '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Cierres registrados</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{sourceComplete ? summary.closed : '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Vencidas</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600">{sourceComplete ? summary.overdue : '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Cierre registrado</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {sourceComplete && summary.recordedClosureRate!==null ? `${summary.recordedClosureRate}%` : '—'}
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="active" className="w-full">
        <TabsList>
          <TabsTrigger value="active">Activas</TabsTrigger>
          <TabsTrigger value="completed">Cierres registrados</TabsTrigger>
          <TabsTrigger value="overdue">Vencidas</TabsTrigger>
        </TabsList>

        <TabsContent value="active" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {actionList
              .filter((a) => ['planned', 'in_progress'].includes(a.status))
              .map((action) => (
                <CorrectiveActionCard key={action.id} action={action} onUpdate={() => mutate()} />
              ))}
          </div>
        </TabsContent>

        <TabsContent value="completed" className="space-y-4">
          <p className="text-sm text-muted-foreground">Estado de cierre reportado; no equivale a respaldo verificado. {sourceComplete && summary.closedWithoutDate>0 ? `${summary.closedWithoutDate} sin fecha real de cierre.` : null}</p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {actionList
              .filter(isRecordedClosure)
              .map((action) => (
                <div key={action.id} className="space-y-1">
                  <CorrectiveActionCard action={action} onUpdate={() => mutate()} />
                  <p className="px-1 text-xs text-muted-foreground">Fecha real de cierre: {validActionDay(action.actual_completion_date)?.split('-').reverse().join('/') ?? 'por verificar'}.</p>
                </div>
              ))}
          </div>
        </TabsContent>

        <TabsContent value="overdue" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {actionList
              .filter((action) => isActionOverdue(action,day))
              .map((action) => (
                <CorrectiveActionCard key={action.id} action={action} onUpdate={() => mutate()} />
              ))}
          </div>
        </TabsContent>
      </Tabs>

      <CorrectiveActionModal open={modalOpen} onOpenChange={setModalOpen} ncId={ncId} onCreate={() => mutate()} />
    </div>
  );
}
