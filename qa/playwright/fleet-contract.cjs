// Independently check the data used by Flota 360. Error messages never contain
// identities, asset names, raw customer values or source references.
const assert = require('node:assert/strict');
const count = (rows, predicate) => rows.filter(predicate).length;
const nonnegative = value => Number.isFinite(value) && value >= 0;
const requireCheck = (result, code) => assert.ok(result, code);
const reportedDue = v => v.reportedEmail.allReportsOverdue === true ||
  (Number.isFinite(v.reportedEmail.remaining) && v.reportedEmail.remaining <= 0);
const metricLabels = {
  total: 'Vehículos canónicos',
  availabilityObserved: 'Con disponibilidad observada',
  preventiveAlerts: 'Con preventivos vencidos',
  documentAlerts: 'Con documentos vencidos o próximos',
  vehiclesWithOrders: 'Con OT abiertas',
};
function checkFleetPayload(payload) {
  requireCheck(Array.isArray(payload?.vehicles) && Array.isArray(payload?.reportedEquipment)
    && Array.isArray(payload?.reviewQueue?.items) && payload?.summary && payload?.sourceStates, 'FLEET_CONTRACT_SHAPE');
  const { vehicles, reportedEquipment, reviewQueue, summary, sourceStates } = payload;
  const all = [...vehicles, ...reportedEquipment];
  requireCheck(all.every(v => typeof v.id === 'string' && v.id.length > 0)
    && new Set(all.map(v => v.id)).size === all.length, 'FLEET_DUPLICATE_IDENTITY');
  requireCheck(all.every(v => v.availability && v.preventive && v.calendar && v.documents &&
    v.meter && v.reportedEmail && v.whatsapp && v.maintenanceEstimate), 'FLEET_ENTRY_SHAPE');
  const complete = (...keys) => keys.every(k => sourceStates[k] === 'complete');
  const expected = {
    total: vehicles.length,
    availabilityObserved: complete('availability') ? count(vehicles, v => v.availability.state === 'observed') : null,
    preventiveAlerts: complete('preventive','calendar') ? count(vehicles, v => v.preventive.overdue > 0 || v.calendar.overdue > 0) : null,
    documentAlerts: complete('documents') ? count(vehicles, v => v.documents.expired > 0 || v.documents.upcoming > 0) : null,
    vehiclesWithOrders: complete('orders') ? count(vehicles, v => v.openOrders > 0) : null,
    meterRecorded: complete('planningMeter') ? count(vehicles, v => v.meter.state === 'recorded') : null,
  };
  for (const [key,value] of Object.entries(expected)) requireCheck(summary[key] === value, 'FLEET_SUMMARY_MISMATCH_' + key);
  requireCheck(all.every(v => v.meter.state !== 'recorded' || (nonnegative(v.meter.value) && ['h','km'].includes(v.meter.unit))), 'FLEET_METER_UNIT');
  requireCheck(all.every(v => !v.maintenanceEstimate.date || (!reportedDue(v) &&
    ['estimate_upcoming','estimated','estimate_due'].includes(v.maintenanceEstimate.state) &&
    Number.isFinite(v.maintenanceEstimate.daysUntil) && v.maintenanceEstimate.daysUntil <= 90)), 'FLEET_ESTIMATE_UNBACKED');
  requireCheck(new Set(reviewQueue.items.map(i => i.key)).size === reviewQueue.items.length, 'FLEET_REVIEW_DUPLICATE');
  requireCheck(reviewQueue.items.every(i => typeof i.key === 'string' && typeof i.required === 'string' &&
    i.required.trim() && Array.isArray(i.sources) && Number.isSafeInteger(i.rowCount) && i.rowCount > 0), 'FLEET_REVIEW_EVIDENCE_SHAPE');
  if (reviewQueue.state === 'complete') requireCheck(nonnegative(reviewQueue.unlinkedRowCount) &&
    reviewQueue.items.filter(i => !i.linked).reduce((sum,i) => sum+i.rowCount,0) === reviewQueue.unlinkedRowCount, 'FLEET_REVIEW_UNLINKED_MISMATCH');
  return expected;
}
module.exports = { checkFleetPayload, metricLabels, reportedDue };
