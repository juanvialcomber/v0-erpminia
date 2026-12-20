import { LEGAL_MANAGEMENT_HREF, contractDeadlineLabels } from '../legal/management-contract-deadlines.mjs';

const isCount = value => Number.isSafeInteger(value) && value >= 0;

export const managementMetricUrls = Object.freeze({
  finance: '/api/finance/payables/next-actions?scope=resumen-gerencia',
  procurement: '/api/procurement/operational-pipeline?scope=resumen-gerencia',
  warehouse: '/api/bodega/motil-counts?scope=resumen-gerencia',
  maintenance: '/api/maintenance/work-orders?scope=resumen-gerencia',
  legal: '/api/legal/cases/contract-deadlines?scope=resumen-gerencia',
});

export const dashboardDestinations = Object.freeze({
  warehouse: '/dashboard/bodega/conteo-motil',
  maintenance: '/dashboard/mantenimiento/ordenes-trabajo',
  legal: LEGAL_MANAGEMENT_HREF,
});

const sources = {
  legal:{source:'motil_contract_cases',total:'total',label:'Casos contractuales abiertos',
    context:'Plazos registrados en Legal. No incluye HSE ni pagos.',
    rows:[['overdue',contractDeadlineLabels.overdue,'attention'],['due_soon',contractDeadlineLabels.due_soon,'neutral'],
      ['later',contractDeadlineLabels.later,'progress'],['unset',contractDeadlineLabels.unset,'neutral']]},

  procurement: {source:'motil_procurement_intake',total:'active',label:'Solicitudes antes de emitir OC',
    context:'Solicitudes operativas de MOTIL. No incluye órdenes ya emitidas.',
    rows:[['draft','Borradores','neutral'],['submitted','Enviadas','attention'],['quoted','Cotizadas','progress']]},
  warehouse: {source:'motil_central_physical_counts',total:'total',label:'Conteos físicos · últimos 30 días',
    context:'Bodega Central (002). Un conteo aprobado no modifica el saldo.',
    rows:[['pending','Por revisar','attention'],['recount_required','Requieren reconteo','neutral'],['approved_for_opening','Aprobados para apertura','progress']]},
  maintenance: {source:'motil_work_orders',total:'total',label:'Órdenes de trabajo activas',
    rows:[['open','Abiertas','attention'],['planned','Planificadas','neutral'],['in_progress','En ejecución','progress']]},
};

export function readManagementMetric(key, payload, now) {
  if (!payload || typeof payload !== 'object' || typeof payload.generatedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T/.test(payload.generatedAt) || !Number.isFinite(now)) return null;
  const checked = Date.parse(payload.generatedAt);
  if (!Number.isFinite(checked) || checked - now > 60_000 || now - checked > 10 * 60_000) return null;

  if (key === 'finance' && payload.source === 'motil_invoice_handoff' &&
    [payload.total, payload.awaitingApproval, payload.awaitingEvidenceOrCorrection, payload.awaitingReceipt].every(isCount) &&
    payload.awaitingApproval + payload.awaitingEvidenceOrCorrection === payload.total &&
    payload.awaitingReceipt <= payload.awaitingEvidenceOrCorrection) {
    return {total:payload.total,label:'Facturas por resolver antes del pago',
      context:'Conciliación de compras de materiales en MOTIL. No equivale a pagos pendientes.',
      detail:[
        {label:'Respaldo o corrección',count:payload.awaitingEvidenceOrCorrection-payload.awaitingReceipt,tone:'attention'},
        {label:'Falta recepción',count:payload.awaitingReceipt,tone:'neutral'},
        {label:'Aprobación de Compras',count:payload.awaitingApproval,tone:'progress'},
      ], checked};
  }
  if (!Object.hasOwn(sources,key)) return null;
  const source = sources[key];
  const total = payload[source.total];
  if (source.source !== payload.source || !isCount(total) || typeof payload.stages !== 'object' || !payload.stages) return null;
  if (key === 'legal' && payload.asOf!==new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now))) return null;
  if (key === 'warehouse' && (payload.warehouse !== '002' || payload.windowDays !== 30)) return null;
  const visibility = payload.visibility;
  if (key === 'maintenance' && !['organization','workshop','assigned'].includes(visibility)) return null;
  const detail = source.rows.map(([id,label,tone])=>({label,tone,count:payload.stages[id],...(key==='legal'?{href:LEGAL_MANAGEMENT_HREF+'?plazo='+id}:{})}));
  if (!detail.every(item=>isCount(item.count)) || detail.reduce((sum,item)=>sum+item.count,0)!==total) return null;
  const context = key === 'maintenance' ? {
    organization:'Órdenes de la organización, sin registros históricos.',
    workshop:'Solo órdenes visibles de tu taller.',
    assigned:'Solo órdenes asignadas a tu cuenta.',
  }[visibility] : source.context;
  return {total,label:source.label,context,detail,checked};
}
