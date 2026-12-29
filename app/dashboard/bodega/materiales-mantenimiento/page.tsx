'use client';

import { useEffect, useState } from 'react';
import { WorkOrderVoucherDecisionPanel } from '@/components/bodega/work-order-voucher-decision-panel';
import { ReviewToolbar } from '@/components/operations/review-toolbar';
import { materialNeedsReview, reviewSearch } from '@/lib/operations-review.mjs';
import useSWR from 'swr';
import Link from 'next/link';
import { AlertTriangle, Boxes, RefreshCw } from 'lucide-react';
import { useModuleAccess } from '@/hooks/use-module-access';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderActions, PageHeaderContent, PageHeaderDescription, PageHeaderEyebrow, PageHeaderTitle } from '@/components/ui/page-header';
import { StatePanel } from '@/components/ui/state-panel';
import {useAssignedRecoveryTargets,recoveryTargets} from '@/components/actions/motil-commitments';
import {replenishmentWindow,type Replenishment} from '@/lib/bodega/replenishment-review.mjs';
import {prioritizeRecoveryRows} from '@/lib/maintenance/recovery-cycle.mjs';

type Row = {
  requirementId: string;
  workOrderId: string;
  workOrderNumber: string | null;
  workOrderTitle: string | null;
  workOrderStatus: string | null;
  priority: string | null;
  scheduledDate: string | null;
  productCode: string | null;
  productName: string | null;
  unit: string | null;
  quantityRequired: number;
  motilDeliveryState?: 'verified' | 'unavailable';
  motilDeliveredQuantity?: string | null;
  motilDeliveredLineCount?: number;
  motilDeliveryExceedsRequired?: boolean;
  historicalQuantityAvailable: number | null;
  historicalShortage: number | null;
  requirementStatus: string | null;
  reportedInstalledQuantity: number | null;
  installationReconciliationStatus: string | null;
  installedReportDate: string | null;
  historicalLaudusConsumption?: boolean;
  requiredDate: string | null;
  notes: string | null;
  observedLaudusQuantity: number | null;
  stockReconciliationState: string;
  operationalResolution: string | null;
  stockSourceDate: string | null;
  stockSyncedAt: string | null;
  replenishment?: Replenishment | null;
};

type ResponseData = {
  sourceAuthority?: {
    authority_state?: string | null;
    authority_reason?: string | null;
    latest_laudus_stock_sync?: string | null;
    latest_laudus_stock_date?: string | null;
  } | null;
  rows?: Row[];
  coverage?: {total:number|null;loaded:number;linked:number;unlinked:number;complete:boolean};
  reportingDay?: string;
  readOnly?: boolean;
  error?: string;
};

const fetcher = async (url: string): Promise<ResponseData> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No se pudo cargar la relación Bodega–Mantención');
  return payload as ResponseData;
};

const motilQuantity = (value: string | null | undefined, unit: string | null) => value == null
  ? 'No verificado'
  : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 6 }).format(Number(value)) + (unit ? ' ' + unit : '');

const quantity = (value: number | null, unit: string | null) => value === null
  ? 'Sin coincidencia actual'
  : new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(value) + (unit ? ' ' + unit : '');

const historicalOrderStatuses = new Set(['completed', 'closed', 'cancelled', 'canceled']);
const isHistoricalOrder = (status: string | null) => historicalOrderStatuses.has(String(status || '').toLowerCase());

const reconciliationLabel: Record<string, string> = {
  aligned: 'Conciliado',
  quantity_mismatch: 'Conciliar cantidad',
  missing_in_motil: 'Sin contraparte MOTIL',
  review_identity_conflict: 'Revisar identidad del producto',
  laudus_only_zero: 'Laudus: saldo cero',
  review: 'En revisión',
};

function dateLabel(value: string | null | undefined) {
  if (!value) return 'Sin fecha';
  // A calendar date from Laudus is not a UTC timestamp. Otherwise Santiago
  // displays the previous day for values such as "2026-11-22".
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
  }
  return new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'America/Santiago' }).format(new Date(value));
}

function timeLabel(value: string | null | undefined) {
  if (!value) return 'Sin sincronización';
  return new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santiago' }).format(new Date(value));
}

const replenishmentLabels: Record<Replenishment['state'], string> = {
  unavailable: 'No se pudo verificar el abastecimiento',
  review: 'Revisar vínculos o cantidades antes de volver a solicitar',
  not_linked: 'Sin solicitud operativa vinculada a este material',
  requested: 'Solicitud existente · sin OC vinculada',
  ordered: 'OC existente · sin cantidad aceptada registrada',
  receipt_partial: 'Recepción aceptada parcial · revisar saldo y entrega a la OT',
  receipt_complete: 'Cantidad ordenada recibida y aceptada · verificar entrega a la OT',
};
const windowLabels = {overdue:'Vencidas',this_week:'Esta semana',later:'Próximas semanas',undated:'Sin fecha'};
const windowOrder = ['overdue','this_week','later','undated'] as const;

function ReplenishmentEvidence({value,shortage}:{value:Replenishment;shortage:number|null}) {
  const fmt = (amount:string) => amount.replace('.', ',') + (value.unit ? ' ' + value.unit : '');
  return <div className="mt-3 space-y-1 rounded-md bg-muted/35 p-3 text-sm" aria-label="Seguimiento de reposición">
    <p className="font-medium">{replenishmentLabels[value.state]}</p>
    {shortage !== null && shortage > 0 && <p className="text-xs text-muted-foreground">Faltante registrado: {quantity(shortage,null)}. No es un conteo físico ni se descuenta de los vales.</p>}
    {value.requestNumber && <p className="text-xs">Solicitud {value.requestNumber}{value.orderNumber && ' · OC ' + value.orderNumber}</p>}
    {value.ordered !== null && <p className="text-xs tabular-nums">Ordenado: {fmt(value.ordered)} · Aceptado en recepción: {value.accepted !== null ? fmt(value.accepted) : 'Sin registro'}</p>}
    {value.accepted !== null && <p className="text-xs text-muted-foreground">La recepción en Compras no confirma que el material se haya entregado a la OT ni que siga disponible.</p>}
  </div>;
}

export default function BodegaMaintenanceSupplyPage() {
  const { data, error, isLoading, mutate } = useSWR('/api/bodega/maintenance-supply', fetcher, { revalidateOnFocus: false });
  const [showHistorical, setShowHistorical] = useState(false);
  const [query,setQuery] = useState('');
  const [scope,setScope] = useState('all');
  const [week,setWeek] = useState<string>('all');
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search);
    const id=params.get('ot');
    if(id){setQuery(id);setShowHistorical(true)}
    if(params.get('vista')==='reposicion')setScope('replenishment');
  },[]);
  const assigned=useAssignedRecoveryTargets('Bodega');
  const targets=assigned.error?[]:recoveryTargets(assigned.data);
  const targetOrders=new Map(targets.filter(item=>item.recovery_work_order_id).map(item=>[item.recovery_work_order_id,item]));
  const { ready: accessReady, canView } = useModuleAccess();
  const canOpenOrders = accessReady && canView('mant_operaciones');

  const sourceAuthority = data?.sourceAuthority;
  const rows = data?.rows || [];
  const activeRows = prioritizeRecoveryRows(rows.filter((row) => !isHistoricalOrder(row.workOrderStatus)),targets,row=>row.workOrderId);
  const historicalRows = rows.filter((row) => isHistoricalOrder(row.workOrderStatus));
  const candidates = showHistorical ? [...activeRows, ...historicalRows] : activeRows;
  const weeklyRows = activeRows.filter(row=>row.replenishment);
  const dueWindow = (row:Row) => replenishmentWindow(row.requiredDate,data?.reportingDay??'');
  const visibleRows = reviewSearch(scope==='replenishment'?weeklyRows:candidates,query,['workOrderId','workOrderNumber','workOrderTitle','productCode','productName'])
    .filter(row=>scope==='all'||(scope==='replenishment'?(week==='all'||week===dueWindow(row)):(!isHistoricalOrder(row.workOrderStatus)&&materialNeedsReview(row))));
  if(scope==='replenishment') visibleRows.sort((a,b)=>windowOrder.indexOf(dueWindow(a))-windowOrder.indexOf(dueWindow(b)) ||
    (a.requiredDate??'9999-12-31').localeCompare(b.requiredDate??'9999-12-31'));
  const historicalLaudusCount = historicalRows.filter((row) => row.historicalLaudusConsumption).length;
  const authorityCurrent = sourceAuthority?.authority_state === 'laudus_primary';

  return <div className="space-y-6">
    <PageHeader>
      <PageHeaderContent>
        <PageHeaderEyebrow>Bodega · Mantención</PageHeaderEyebrow>
        <PageHeaderTitle>Materiales de OT</PageHeaderTitle>
        <PageHeaderDescription>Consulta materiales registrados en órdenes de trabajo y compáralos con Bodega Central (002). Esta vista no modifica entregas ni existencias.</PageHeaderDescription>
      </PageHeaderContent>
      <PageHeaderActions>
        {canOpenOrders ? <Button asChild variant="outline"><Link href="/dashboard/mantenimiento/ordenes-trabajo">Ver órdenes de trabajo</Link></Button> : null}
        <Button variant="outline" onClick={() => void mutate()} disabled={isLoading}><RefreshCw className="h-4 w-4" />Actualizar</Button>
      </PageHeaderActions>
    </PageHeader>

    <details className="rounded-lg border bg-card">
      <summary className="cursor-pointer p-3 text-sm font-medium">Cómo se verifican las cantidades</summary>
      <section className="grid gap-3 border-t p-3 md:grid-cols-2">
      <div className="rounded-lg border bg-card p-4">
        <div className="flex items-center gap-2"><Boxes className="h-4 w-4 text-muted-foreground" /><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fuente de stock</p></div>
        <p className="mt-2 font-medium">{authorityCurrent ? 'Laudus como referencia de validación' : 'Corte Laudus en revisión'}</p>
        <p className="mt-1 text-sm text-muted-foreground">{sourceAuthority?.authority_reason || 'La autoridad de stock no está confirmada.'}</p>
        <p className="mt-2 text-xs text-muted-foreground">Corte: {dateLabel(sourceAuthority?.latest_laudus_stock_date)} · Sincronizado: {timeLabel(sourceAuthority?.latest_laudus_stock_sync)}</p>
      </div>
      <div className="rounded-lg border bg-muted/20 p-4">
        <div className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-muted-foreground" /><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cómo leer las cantidades</p></div>
        <p className="mt-2 text-sm">Laudus es una referencia para revisar cantidades. No confirma reserva ni existencia física.</p>
        <p className="mt-1 text-xs text-muted-foreground">Esta etapa es de consulta: todavía no importa ni reemplaza saldos. Las acciones operacionales de MOTIL siguen funcionando sin bloqueo.</p>
      </div>
      </section>
    </details>

    {error ? <StatePanel title="No se pudo cargar la relación" description={error.message} /> : null}
    {isLoading ? <StatePanel title="Cargando materiales de OT" description="Consultando requerimientos y la fuente de stock." /> : null}
    {!error && data?.coverage && !data.coverage.complete && <p role="status" className="rounded-md border bg-muted/30 p-3 text-sm">Cobertura parcial · {data.coverage.linked} vinculados de {data.coverage.total ?? 'total no confirmado'} requerimientos; {data.coverage.unlinked} sin vínculo OT/producto entre los revisados. Los filtros solo cubren registros vinculados.</p>}
    {!isLoading && !error && rows.length === 0 ? <StatePanel title={data?.coverage?.complete ? "Aún no hay materiales registrados para estas OT" : "No hay materiales vinculados en la consulta"} description="Abre una OT vigente y registra sus materiales necesarios. No se crean solicitudes automáticamente." /> : null}
    {!isLoading && !error && rows.length > 0 && activeRows.length === 0 ? (
      <StatePanel title="Sin materiales solicitados en OT activas" description="Los materiales registrados pertenecen a OT finalizadas. Para nuevas solicitudes, Planificación debe registrar los materiales en una OT vigente; el historial no representa entregas pendientes." actions={canOpenOrders ? <Button asChild variant="outline" size="sm"><Link href="/dashboard/mantenimiento/ordenes-trabajo">Revisar OT activas</Link></Button> : undefined} />
    ) : null}

    {!isLoading && !error && rows.length > 0 ? <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Materiales solicitados · OT activas</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{activeRows.length} actuales</Badge>
          {historicalLaudusCount > 0 ? <Badge variant="outline">{historicalLaudusCount} consumos históricos Laudus</Badge> : null}
          {historicalRows.length > 0 ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setShowHistorical((current) => !current)}>
              {showHistorical ? 'Ocultar historial' : `Ver ${historicalRows.length} históricos`}
            </Button>
          ) : null}
        </div>
      </div>
      <ReviewToolbar query={query} onQuery={setQuery} placeholder="OT, código o material" filter={scope} onFilter={setScope}
        options={ [['all','Todos'],['review','Por conciliar'],['replenishment','Reposición de OT']] } count={visibleRows.length} total={scope==='replenishment'?weeklyRows.length:candidates.length}/>
      {scope==='replenishment' && <div className="space-y-2 rounded-md bg-muted/30 p-3 text-sm">
        <p className="font-medium">Reposición semanal</p>
        <p className="text-xs text-muted-foreground">Revisa primero si ya existe una solicitud o una recepción para el material. La vista no crea compras ni cambia consumos.</p>
        {data?.reportingDay && <label className="flex flex-wrap items-center gap-2 text-xs">Fecha requerida
          <select aria-label="Fecha requerida" className="rounded-md bg-background px-2 py-1" value={week} onChange={event=>setWeek(event.target.value)}>
            <option value="all">Todas</option>
            {windowOrder.map(value=><option key={value} value={value}>{windowLabels[value]} · {weeklyRows.filter(row=>dueWindow(row)===value).length}</option>)}
          </select>
        </label>}
        {!data?.coverage?.complete && <p className="text-xs text-muted-foreground">Los conteos cubren solo los requerimientos vinculados de esta consulta.</p>}
      </div>}
      {!visibleRows.length && <p className="text-sm text-muted-foreground">Sin materiales para esta selección.</p>}
      {visibleRows.map((row) => {
        const historical = isHistoricalOrder(row.workOrderStatus);
        const stateLabel = row.historicalLaudusConsumption ? 'Histórico Laudus' : reconciliationLabel[row.stockReconciliationState] || 'Revisar fuente';
        return <article key={row.requirementId} className="rounded-lg border bg-card p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{row.workOrderNumber || 'OT sin folio'}</p>
                {!historical&&targetOrders.has(row.workOrderId)?<Badge variant="outline">Recuperación · {dateLabel(targetOrders.get(row.workOrderId)?.due_date)}</Badge>:null}
                <Badge variant={historical ? 'outline' : 'secondary'}>{historical ? 'Histórica' : (row.workOrderStatus || 'Estado sin dato')}</Badge>
                {row.priority ? <Badge variant="outline">{row.priority}</Badge> : null}
                {scope==='replenishment' && <Badge variant="outline">{windowLabels[dueWindow(row)]}{row.requiredDate?' · '+dateLabel(row.requiredDate):''}</Badge>}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{row.workOrderTitle || 'Sin título de OT'} · {row.productCode || 'Sin código'} · {row.productName || 'Producto sin nombre'}</p>
            </div>
            {canOpenOrders && <Link className="text-xs text-primary underline" href={'/dashboard/mantenimiento/ordenes-trabajo/'+encodeURIComponent(row.workOrderId)+'#materiales-ot'}>Abrir OT</Link>}
            <Badge variant={row.stockReconciliationState === 'aligned' ? 'secondary' : 'outline'}>{stateLabel}</Badge>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Cantidad solicitada</p><p className="mt-1 font-medium">{quantity(row.quantityRequired, row.unit)}</p></div>
            <div className="rounded-md bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Existencia observada · Laudus Central (002)</p><p className="mt-1 font-medium">{quantity(row.observedLaudusQuantity, row.unit)}</p></div>
            <div className="rounded-md bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Estado del requerimiento</p><p className="mt-1 font-medium">{row.historicalLaudusConsumption ? 'Consumo histórico considerado en Laudus' : historical ? 'Histórico · sin compra pendiente' : row.requirementStatus === 'procurement_needed' ? 'Compra por revisar' : row.requirementStatus === 'fulfilled' ? 'Atendido' : row.requirementStatus === 'pending' ? 'Pendiente de revisión' : 'Estado sin confirmar'}</p></div>
            <div className="rounded-md bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Último dato de stock</p><p className="mt-1 font-medium">{timeLabel(row.stockSyncedAt)}</p></div>
          </div>
          <div className="mt-3 rounded-md border border-border bg-muted/20 p-3 text-xs space-y-1">
            <p className="font-medium">Entregado por vales MOTIL: {row.motilDeliveryState === 'verified' ? motilQuantity(row.motilDeliveredQuantity, row.unit) : 'No verificado'}</p>
            {row.motilDeliveryState === 'verified'
              ? <p className="text-muted-foreground">Retiro real registrado en Bodega Central ({row.motilDeliveredLineCount ?? 0} líneas con retiro). No equivale por sí solo a instalación declarada ni ajusta stock al leer esta vista. <Link className="text-primary underline" prefetch={false} href="/dashboard/bodega/vales">Ver vales</Link></p>
              : <p className="text-amber-800">No se pudo verificar el detalle de vales; no se muestra cero como sustituto. <Link className="text-primary underline" prefetch={false} href="/dashboard/bodega/vales">Revisar en vales</Link></p>}
            {row.motilDeliveryExceedsRequired ? <p className="font-medium text-amber-800">Retiro MOTIL supera el requerido de la OT</p> : null}
          </div>
          {!historical && !row.historicalLaudusConsumption && <WorkOrderVoucherDecisionPanel key={row.requirementId} requirementId={row.requirementId}/>}
          {!historical && row.replenishment && <ReplenishmentEvidence value={row.replenishment} shortage={row.historicalShortage}/>}
          {row.reportedInstalledQuantity !== null ? (
            <p className="mt-3 rounded-md border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
              Supervisión declaró {quantity(row.reportedInstalledQuantity, row.unit)} como instalados.
              {row.historicalLaudusConsumption
                ? ' Consumo considerado en el saldo histórico Laudus; no requiere otro descuento ni acredita un movimiento individual.'
                : row.installationReconciliationStatus === 'reconciled'
                ? ' La conciliación está registrada.'
                : ' Pendiente de conciliar con Bodega. Esto no es una entrega verificada ni descuenta existencias.'}
            </p>
          ) : null}
          {historical ? <p className="mt-3 text-xs text-muted-foreground">Requerimiento asociado a una OT histórica: no genera nuevas obligaciones de compra ni de entrega.</p> : null}
          {row.notes ? <p className="mt-3 text-sm text-muted-foreground">{row.notes}</p> : null}
        </article>;
      })}
    </div> : null}
  </div>;
}
