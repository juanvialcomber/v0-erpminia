// Pure read-only trace between procurement operational receipt lines and posted MOTIL receipt book entries.
const SCALE = BigInt(1000000);
const ZERO = BigInt(0);
const DECIMAL_RE = /^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,6}))?$/;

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

export const RECEIPT_TRACE_STATUSES = Object.freeze([
  'needs_count_and_opening',
  'pending_receipt_opened_product',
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
    };
    const amount = micros(row.accepted);
    if (amount === null || amount < ZERO) current.invalidAccepted = true;
    else current.acceptedMicros += amount;
    current.lineIds.push(row.lineId);
    // All lines of the same receipt share these flags; conservative false wins for stock/county readiness.
    current.inPilotStock = current.inPilotStock && row.inPilotStock === true;
    groups.set(key, current);
  }

  const bookByProductRef = new Map();
  for (const row of Array.isArray(bookRows) ? bookRows : []) {
    if (!row?.canonical_product_id || typeof row.reference_doc !== 'string') continue;
    const ref = row.reference_doc.trim();
    if (!ref) continue;
    const delta = micros(row.quantity_delta);
    if (delta === null || delta <= ZERO) continue;
    const key = `${row.canonical_product_id}|${ref}`;
    const prev = bookByProductRef.get(key) || { micros: ZERO, rows: 0 };
    prev.micros += delta;
    prev.rows += 1;
    bookByProductRef.set(key, prev);
  }

  const items = [...groups.values()].map((g) => {
    const sourceText = `${g.sourceFile || ''} ${g.sku || ''}`;
    const isTest = /uat|test/i.test(sourceText);
    const refBook = bookByProductRef.get(`${g.productId}|${g.receiptNumber.trim()}`);
    const bookLineCount = refBook?.rows || 0;
    const bookQuantity = refBook ? fromMicros(refBook.micros) : null;
    const acceptedQuantity = fromMicros(g.acceptedMicros);

    let status = 'needs_count_and_opening';
    let action = 'count_and_open';
    if (isTest) {
      status = 'test_or_uat';
      action = 'none';
    } else if (g.invalidAccepted) {
      status = 'review_source';
      action = 'review';
    } else if (bookLineCount > 0) {
      if (refBook.micros === g.acceptedMicros) {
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
      isTestSource: isTest,
      bookReferenceQuantity: bookQuantity,
      bookReferenceLineCount: bookLineCount,
      status,
      action,
    };
  }).sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')) || a.receiptNumber.localeCompare(b.receiptNumber) || a.productId.localeCompare(b.productId));

  const summary = {
    totalGroups: items.length,
    pendingOperationalCount: items.filter((i) => i.status === 'needs_count_and_opening' || i.status === 'pending_receipt_opened_product').length,
    recordedExactCount: items.filter((i) => i.status === 'recorded_exact_reference').length,
    mismatchCount: items.filter((i) => i.status === 'reference_quantity_mismatch').length,
    reviewCount: items.filter((i) => i.status === 'review_source' || i.status === 'product_not_valid_for_count').length,
    testCount: items.filter((i) => i.status === 'test_or_uat').length,
  };

  return { items, summary };
}
