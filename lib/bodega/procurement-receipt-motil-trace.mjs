// Pure read-only trace between procurement operational receipt lines and posted MOTIL receipt book entries.
const SCALE = BigInt(1000000);
const ZERO = BigInt(0);
const DECIMAL_RE = /^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,6}))?$/;
const SENTINEL_DOC_REFS = new Set(['motil_manual_receipt', 'motil_opening_count', 'motil_count_adjustment']);

function micros(value) {
  if (typeof value !== 'string') return null;
  const m = DECIMAL_RE.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1]) * SCALE + BigInt((m[2] || '').padEnd(6, '0'));
}

function fromMicros(value) {
  if (value === ZERO) return '0';
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

// Current motil_bodega_movement_command_v1 writes reference_doc='motil_manual_receipt'
// and persists the exact document in request_payload.reference plus reason suffix
// "<motivo> · <referencia>". Older rows (20261130163000 window) stored reference_doc directly.
export function bookRowMatchesReceiptRef(row, targetRef) {
  const ref = typeof targetRef === 'string' ? targetRef.trim() : '';
  if (!ref) return false;
  const payloadRef = typeof row?.request_payload?.reference === 'string'
    ? row.request_payload.reference.trim()
    : '';
  if (payloadRef) return payloadRef === ref;
  const docRef = typeof row?.reference_doc === 'string' ? row.reference_doc.trim() : '';
  if (docRef && !SENTINEL_DOC_REFS.has(docRef)) return docRef === ref;
  const reason = typeof row?.reason === 'string' ? row.reason.trim() : '';
  return reason === ref || reason.endsWith(` · ${ref}`);
}

export function bookRowMatchesReceiptGroup(row, group) {
  if (row?.reference_id && group?.receiptId && String(row.reference_id).toLowerCase() === String(group.receiptId).toLowerCase()) return true;
  return bookRowMatchesReceiptRef(row, group?.receiptNumber);
}

export const RECEIPT_TRACE_STATUSES = Object.freeze([
  'needs_count_and_opening',
  'pending_receipt_opened_product',
  'likely_in_opening_count',
  'opening_coverage_unverified',
  'recorded_exact_reference',
  'reference_quantity_mismatch',
  'product_not_valid_for_count',
  'review_source',
  'test_or_uat',
]);

export function buildProcurementReceiptMotilTrace(lines = [], bookRows = []) {
  const groups = new Map();
  for (const row of Array.isArray(lines) ? lines : []) {
    if (!row?.receiptId || !row?.productId || !row?.receiptNumber) continue;
    const key = `${row.receiptId}:${row.productId}`;
    const current = groups.get(key) || {
      key,
      receiptId: String(row.receiptId),
      receiptNumber: String(row.receiptNumber),
      receivedAt: row.receivedAt || null,
      productId: String(row.productId),
      sku: row.sku || null,
      productName: row.productName || null,
      unit: row.unit || null,
      lineIds: [],
      acceptedMicros: ZERO,
      invalidAccepted: false,
      inPilotStock: row.inPilotStock === true,
      canCount: row.isActive === true && row.validationStatus === 'valid' && Boolean(row.sku && row.unit),
      sourceFile: row.sourceFile || null,
      openingCountId: row.openingCountId || null,
      openingCountedAt: row.openingCountedAt || null,
      openingOpenedAt: row.openingOpenedAt || null,
      openingCountedQuantity: row.openingCountedQuantity ?? null,
    };
    const amount = micros(row.accepted);
    if (amount === null || amount < ZERO) current.invalidAccepted = true;
    else current.acceptedMicros += amount;
    current.lineIds.push(row.lineId);
    // All lines of the same receipt share these flags; conservative false wins for stock/county readiness.
    current.inPilotStock = current.inPilotStock && row.inPilotStock === true;
    groups.set(key, current);
  }

  const bookByProduct = new Map();
  for (const row of Array.isArray(bookRows) ? bookRows : []) {
    if (!row?.canonical_product_id) continue;
    const delta = micros(row.quantity_delta);
    if (delta === null || delta <= ZERO) continue;
    const pid = String(row.canonical_product_id);
    const list = bookByProduct.get(pid) || [];
    list.push({ ...row, _deltaMicros: delta });
    bookByProduct.set(pid, list);
  }

  const items = [...groups.values()].map((g) => {
    const sourceText = `${g.sourceFile || ''} ${g.sku || ''}`;
    const isTest = /uat|test/i.test(sourceText);
    const matchedBook = (bookByProduct.get(g.productId) || []).filter((r) => bookRowMatchesReceiptGroup(r, g));
    const bookLineCount = matchedBook.length;
    const bookReceiptIdLineCount = matchedBook.filter((r) => r.reference_id && String(r.reference_id).toLowerCase() === String(g.receiptId).toLowerCase()).length;
    const refMicros = matchedBook.reduce((acc, r) => acc + r._deltaMicros, ZERO);
    const bookQuantity = bookLineCount ? fromMicros(refMicros) : null;
    const acceptedQuantity = fromMicros(g.acceptedMicros);
    const countedMs = Date.parse(g.openingCountedAt || g.openingOpenedAt || '');
    const receivedMs = Date.parse(g.receivedAt || '');

    let status = 'needs_count_and_opening';
    let action = 'count_and_open';
    if (isTest) {
      status = 'test_or_uat';
      action = 'none';
    } else if (g.invalidAccepted) {
      status = 'review_source';
      action = 'review';
    } else if (bookLineCount > 0) {
      if (refMicros === g.acceptedMicros) {
        status = 'recorded_exact_reference';
        action = 'none';
      } else {
        status = 'reference_quantity_mismatch';
        action = 'review';
      }
    } else if (!g.inPilotStock && g.canCount) {
      status = 'needs_count_and_opening';
      action = 'count_and_open';
    } else if (!g.inPilotStock && !g.canCount) {
      status = 'product_not_valid_for_count';
      action = 'review';
    } else if (Number.isFinite(countedMs) && Number.isFinite(receivedMs) && countedMs >= receivedMs) {
      // Opening physical count happened after the operational receipt: the received units may
      // already be inside the counted opening balance. Never prompt a fresh receipt blindly.
      status = 'likely_in_opening_count';
      action = 'review_opening';
    } else if (!Number.isFinite(countedMs) || !Number.isFinite(receivedMs)) {
      status = 'opening_coverage_unverified';
      action = 'review_opening';
    } else {
      status = 'pending_receipt_opened_product';
      action = 'receipt_in_movements';
    }

    return {
      key: g.key,
      receiptId: g.receiptId,
      receiptNumber: g.receiptNumber,
      receivedAt: g.receivedAt,
      productId: g.productId,
      sku: g.sku,
      productName: g.productName,
      unit: g.unit,
      acceptedQuantity: g.invalidAccepted ? null : acceptedQuantity,
      acceptedLineCount: g.lineIds.length,
      lineIds: g.lineIds,
      recommendedReference: g.receiptNumber,
      inPilotStock: g.inPilotStock,
      openingCountId: g.openingCountId,
      openingCountedAt: g.openingCountedAt,
      openingOpenedAt: g.openingOpenedAt,
      openingCountedQuantity: g.openingCountedQuantity,
      isTestSource: isTest,
      bookReferenceQuantity: bookQuantity,
      bookReferenceLineCount: bookLineCount,
      bookReceiptIdLineCount,
      status,
      action,
    };
  }).sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')) || a.receiptNumber.localeCompare(b.receiptNumber) || a.productId.localeCompare(b.productId));

  const summary = {
    totalGroups: items.length,
    pendingOperationalCount: items.filter((i) => i.status === 'needs_count_and_opening' || i.status === 'pending_receipt_opened_product').length,
    recordedExactCount: items.filter((i) => i.status === 'recorded_exact_reference').length,
    mismatchCount: items.filter((i) => i.status === 'reference_quantity_mismatch').length,
    reviewCount: items.filter((i) => ['review_source', 'product_not_valid_for_count', 'likely_in_opening_count', 'opening_coverage_unverified'].includes(i.status)).length,
    testCount: items.filter((i) => i.status === 'test_or_uat').length,
  };

  return { items, summary };
}
