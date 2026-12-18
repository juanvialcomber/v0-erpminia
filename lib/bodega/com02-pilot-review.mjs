import {parseVoucherFolio} from './voucher-queue.mjs';

const trainingMarker = /(?:\bPRUEBA\s+MOTIL\b|\bUAT\b)/iu;
const displayText = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const quantity = value => typeof value === 'string' && /^\d+(?:\.\d{1,6})?$/.test(value) ? value : null;

export function com02PilotReview(payload, folio) {
  if (!Array.isArray(payload?.rows) || !Array.isArray(payload?.warehouses)) return {state:'unavailable'};
  if (payload.rows.length === 0) return {state:'not_found'};
  const row = payload.rows[0];
  const actualFolio = Number.isSafeInteger(row?.folio) ? String(row.folio) : row?.folio;
  if (payload.rows.length !== 1 || !folio || parseVoucherFolio(actualFolio) !== folio) return {state:'unavailable'};
  // A label in either field can exclude a training case; no label can certify a real case.
  if ([row.reason, row.decision_reason].some(value => typeof value === 'string' && trainingMarker.test(value))) {
    return {state:'training'};
  }
  const central = payload.warehouses.filter(warehouse => warehouse?.code === '002');
  if (central.length !== 1 || !central[0].id) return {state:'unavailable'};
  if (row.warehouse_id !== central[0].id) return {state:'outside_central'};
  if (row.status === 'cancelled' || row.status === 'rejected') return {state:'closed_without_acceptance'};

  const orders = Array.isArray(payload.orders) ? payload.orders : [];
  const users = Array.isArray(payload.users) ? payload.users : [];
  const lines = Array.isArray(row.warehouse_consumption_voucher_lines) ? row.warehouse_consumption_voucher_lines : [];
  return {
    state:'review',
    workOrder: displayText(orders.find(order => row.work_order_id && order?.id === row.work_order_id)?.work_order_number),
    receiver: displayText(users.find(user => row.receiver_id && user?.id === row.receiver_id)?.full_name),
    lines: lines.filter(line => line?.id).map(line => ({
      id:line.id,
      sku:displayText(line.product_code),
      name:displayText(line.product_name),
      unit:displayText(line.unit),
      requested:quantity(line.quantity_exact),
      recorded:quantity(line.delivered_exact),
      pending:line.stockReconciliationPending === true,
    })),
  };
}
