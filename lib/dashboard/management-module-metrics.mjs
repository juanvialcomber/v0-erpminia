const isCount = value => Number.isSafeInteger(value) && value >= 0;

export const managementMetricUrls = Object.freeze({
  finance: '/api/finance/payables/next-actions?scope=resumen-gerencia',
  procurement: '/api/procurement/operational-pipeline?scope=resumen-gerencia',
});

export function readManagementMetric(key, payload, now) {
  if (!payload || typeof payload !== 'object' || typeof payload.generatedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T/.test(payload.generatedAt) || !Number.isFinite(now)) return null;
  const checked = Date.parse(payload.generatedAt);
  // A previous successful read is not current evidence after refresh failures or while offline.
  if (!Number.isFinite(checked) || checked - now > 60_000 || now - checked > 10 * 60_000) return null;

  if (key === 'finance' && payload.source === 'motil_invoice_handoff' &&
    [payload.total, payload.awaitingApproval, payload.awaitingEvidenceOrCorrection].every(isCount) &&
    payload.awaitingApproval + payload.awaitingEvidenceOrCorrection === payload.total) {
    return { total: payload.total, label: 'Facturas por resolver antes del pago',
      detail: [
        {label:'Respaldo o corrección',count:payload.awaitingEvidenceOrCorrection},
        {label:'Aprobación de Compras',count:payload.awaitingApproval},
      ], checked };
  }
  if (key === 'procurement' && payload.source === 'motil_procurement_intake' && isCount(payload.active)) {
    return { total: payload.active, label: 'Solicitudes antes de emitir OC',
      detail: [], checked };
  }
  return null;
}
