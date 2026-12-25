import {verifiedVoucherWorkOrder} from './voucher-work-order-evidence.mjs';
import {parseVoucherFolio} from './voucher-queue.mjs';

const trainingMarker = /(?:\bPRUEBA\s+MOTIL\b|\bUAT\b)/iu;
const displayText = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const quantity = value => typeof value === 'string' && /^\d+(?:\.\d{1,6})?$/.test(value) ? value : null;

function lineMovement(evidence,lineId) {
  if (evidence===undefined) return null; // No extra ledger access on this lookup.
  if (!Array.isArray(evidence)) return {state:'unavailable'};
  const matches=evidence.filter(row=>row?.lineId===lineId);
  if (matches.length!==1) return {state:'unavailable'};
  const move=matches[0];
  if (move.state==='not_linked') return {state:'not_linked'};
  if (move.state==='recorded' && quantity(move.quantity)!==null && Number.isSafeInteger(move.issueCount) && move.issueCount>0 &&
      Number.isSafeInteger(move.withoutIssueCount) && move.withoutIssueCount>=0) {
    return {state:'recorded',quantity:move.quantity,issueCount:move.issueCount,withoutIssueCount:move.withoutIssueCount};
  }
  return {state:'unavailable'};
}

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

  const users = Array.isArray(payload.users) ? payload.users : [];
  const lines = Array.isArray(row.warehouse_consumption_voucher_lines) ? row.warehouse_consumption_voucher_lines : [];
  return {
    state:'review',
    workOrder: verifiedVoucherWorkOrder(row.work_order_id,payload.workOrderEvidence),
    receiver: displayText(users.find(user => row.receiver_id && user?.id === row.receiver_id)?.full_name),
    lines: lines.filter(line => line?.id).map(line => ({
      id:line.id,
      sku:displayText(line.product_code),
      name:displayText(line.product_name),
      unit:displayText(line.unit),
      requested:quantity(line.quantity_exact),
      recorded:quantity(line.delivered_exact),
      pending:line.stockReconciliationPending === true,
      movement:lineMovement(payload.movementEvidence,line.id),
    })),
  };
}
