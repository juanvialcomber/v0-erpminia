// Exact 6-decimal aggregation of real MOTIL voucher deliveries per work order + product.
const SCALE = BigInt(1000000);
const ZERO = BigInt(0);
const DECIMAL_RE = /^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,6}))?$/;

function micros(value) {
  if (typeof value !== 'string') return null;
  const match = DECIMAL_RE.exec(value.trim());
  if (!match) return null;
  return BigInt(match[1]) * SCALE + BigInt((match[2] || '').padEnd(6, '0'));
}

function fromMicros(value) {
  if (value === ZERO) return '0';
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export const MOTIL_OT_DELIVERY_EMPTY = Object.freeze({ quantity: '0', lineCount: 0, invalidLineCount: 0 });

export function motilOtDeliveryKey(workOrderId, canonicalProductId) {
  return `${String(workOrderId || '')}:${String(canonicalProductId || '')}`;
}

/**
 * rows: [{ work_order_id, canonical_product_id, delivered }] — caller filters org, warehouse 002 and valid voucher status.
 * Invalid, negative or >6-decimal values are skipped and counted in invalidLineCount, never silently rounded or summed as floats.
 */
export function summarizeMotilOtDeliveries(rows = []) {
  const summary = Object.create(null);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row?.work_order_id || !row?.canonical_product_id) continue;
    const key = motilOtDeliveryKey(row.work_order_id, row.canonical_product_id);
    const current = summary[key] || { micros: ZERO, lineCount: 0, invalidLineCount: 0 };
    const amount = micros(row.delivered);
    if (amount === null) {
      current.invalidLineCount += 1;
    } else if (amount > ZERO) {
      current.micros += amount;
      current.lineCount += 1;
    }
    summary[key] = current;
  }
  const out = Object.create(null);
  for (const [key, value] of Object.entries(summary)) {
    out[key] = { quantity: fromMicros(value.micros), lineCount: value.lineCount, invalidLineCount: value.invalidLineCount };
  }
  return out;
}

export function motilOtDeliveryFor(summary, workOrderId, canonicalProductId) {
  return summary?.[motilOtDeliveryKey(workOrderId, canonicalProductId)] || MOTIL_OT_DELIVERY_EMPTY;
}

export function motilDeliveryExceedsRequired(delivered, required) {
  const deliveredMicros = micros(delivered);
  const requiredMicros = micros(typeof required === 'number' ? String(required) : required);
  if (deliveredMicros === null || requiredMicros === null) return false;
  return deliveredMicros > requiredMicros;
}
