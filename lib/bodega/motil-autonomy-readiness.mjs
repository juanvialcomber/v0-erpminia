// Read-only readiness of MOTIL pilot-opened materials in Central 002 to operate on the MOTIL book.
const SCALE = BigInt(1000000);
const ZERO = BigInt(0);
const DECIMAL_RE = /^(-?)(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,6}))?$/;
const LAUDUS_TOLERANCE = 1e-6;

function micros(value) {
  if (typeof value !== 'string') return null;
  const m = DECIMAL_RE.exec(value.trim());
  if (!m) return null;
  const magnitude = BigInt(m[2]) * SCALE + BigInt((m[3] || '').padEnd(6, '0'));
  return m[1] === '-' ? -magnitude : magnitude;
}

function fromMicros(value) {
  if (value === ZERO) return '0';
  const neg = value < ZERO;
  const abs = neg ? -value : value;
  const whole = abs / SCALE;
  const fraction = (abs % SCALE).toString().padStart(6, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const maxIso = (a, b) => (!a ? b || null : !b ? a : a >= b ? a : b);

export const AUTONOMY_STATUSES = Object.freeze([
  'ready_autonomous',
  'book_out_of_sync',
  'pending_reconciliation',
  'verification_unstable',
]);

export function buildMotilAutonomyReadiness({
  pilotRows = [],
  stockRows = [],
  bookRows = [],
  queueRows = [],
  mappingRows = [],
  laudusStocks = [],
} = {}) {
  const stocksByProduct = new Map();
  const stockById = new Map();
  for (const s of Array.isArray(stockRows) ? stockRows : []) {
    if (!s?.id || !s?.canonical_product_id) continue;
    stockById.set(String(s.id), s);
    const pid = String(s.canonical_product_id);
    const list = stocksByProduct.get(pid) || [];
    list.push(s);
    stocksByProduct.set(pid, list);
  }

  const bookByStock = new Map();
  for (const m of Array.isArray(bookRows) ? bookRows : []) {
    if (!m?.stock_id || (m.posting_state && m.posting_state !== 'posted')) continue;
    const sid = String(m.stock_id);
    const entry = bookByStock.get(sid) || { sumMicros: ZERO, lineCount: 0, hasOpening: false, hasInvalidDelta: false };
    const delta = micros(m.quantity_delta == null ? null : String(m.quantity_delta));
    if (delta === null) entry.hasInvalidDelta = true;
    else entry.sumMicros += delta;
    entry.lineCount += 1;
    if (m.movement_kind === 'opening') entry.hasOpening = true;
    bookByStock.set(sid, entry);
  }

  const queueByProduct = new Map();
  for (const q of Array.isArray(queueRows) ? queueRows : []) {
    if (!q?.canonical_product_id) continue;
    const pid = String(q.canonical_product_id);
    const entry = queueByProduct.get(pid) || { count: 0, micros: ZERO, invalidQty: false };
    const amount = micros(q.quantity == null ? null : String(q.quantity));
    if (amount === null) entry.invalidQty = true;
    else entry.micros += amount;
    entry.count += 1;
    queueByProduct.set(pid, entry);
  }

  const extByCanonical = new Map();
  for (const r of Array.isArray(mappingRows) ? mappingRows : []) {
    if (!r?.canonical_product_id || !r?.external_id) continue;
    const pid = String(r.canonical_product_id);
    if (!extByCanonical.has(pid)) extByCanonical.set(pid, new Set());
    extByCanonical.get(pid).add(String(r.external_id));
  }
  const laudusByExt = new Map();
  let laudusSourceDateTo = null;
  let laudusSyncedAt = null;
  for (const r of Array.isArray(laudusStocks) ? laudusStocks : []) {
    const ext = String(r?.product_external_id || '').trim();
    if (!ext) continue;
    const n = num(r.stock);
    const prev = laudusByExt.get(ext) || { quantity: 0, rows: 0, invalid: false, sourceDateTo: null };
    if (n === null) prev.invalid = true;
    else prev.quantity = round6(prev.quantity + n);
    prev.rows += 1;
    prev.sourceDateTo = maxIso(prev.sourceDateTo, r.source_date_to || null);
    laudusByExt.set(ext, prev);
    laudusSourceDateTo = maxIso(laudusSourceDateTo, r.source_date_to || null);
    laudusSyncedAt = maxIso(laudusSyncedAt, r.synced_at || null);
  }

  const seen = new Set();
  const items = [];
  for (const row of Array.isArray(pilotRows) ? pilotRows : []) {
    if (!row?.canonical_product_id) continue;
    const pid = String(row.canonical_product_id);
    if (seen.has(pid)) continue;
    seen.add(pid);

    const stockMatches = stocksByProduct.get(pid) || [];
    const pilotStockId = row.stock_id ? String(row.stock_id) : null;
    const stock = pilotStockId ? (stockById.get(pilotStockId) || null) : (stockMatches[0] || null);
    const uniqueStockOk = stockMatches.length === 1 && Boolean(stock) && String(stockMatches[0].id) === String(stock.id);

    const onHandMicros = stock && stock.quantity_on_hand != null ? micros(String(stock.quantity_on_hand)) : null;
    const reservedMicros = stock && stock.quantity_reserved != null ? micros(String(stock.quantity_reserved)) : null;
    const balancesValid = onHandMicros !== null && reservedMicros !== null
      && onHandMicros >= ZERO && reservedMicros >= ZERO && reservedMicros <= onHandMicros;

    const b = stock ? bookByStock.get(String(stock.id)) : null;
    const bookLineCount = b?.lineCount || 0;
    const bookConsistent = Boolean(
      uniqueStockOk && balancesValid && b && bookLineCount > 0 && b.hasOpening && !b.hasInvalidDelta
      && onHandMicros !== null && b.sumMicros === onHandMicros,
    );

    const q = queueByProduct.get(pid) || { count: 0, micros: ZERO, invalidQty: false };
    let status = 'ready_autonomous';
    if (!bookConsistent) status = 'book_out_of_sync';
    else if (q.count > 0) status = 'pending_reconciliation';

    const extIds = [...(extByCanonical.get(pid) || [])].sort();
    let laudusQty = 0;
    let foundLaudus = false;
    let laudusInvalid = false;
    for (const ext of extIds) {
      const pos = laudusByExt.get(ext);
      if (!pos || pos.rows === 0) continue;
      foundLaudus = true;
      laudusQty = round6(laudusQty + pos.quantity);
      laudusInvalid = laudusInvalid || pos.invalid;
    }
    const motilOnHand = onHandMicros !== null ? fromMicros(onHandMicros) : null;
    const motilOnHandNum = onHandMicros !== null ? Number(onHandMicros) / 1e6 : null;
    const laudusOnHand = foundLaudus && !laudusInvalid ? laudusQty : null;
    const laudusState = laudusOnHand === null || motilOnHandNum === null
      ? 'not_in_laudus_002'
      : Math.abs(motilOnHandNum - laudusOnHand) <= LAUDUS_TOLERANCE ? 'aligned' : 'diverged';

    items.push({
      canonicalProductId: pid,
      stockId: stock?.id ? String(stock.id) : pilotStockId,
      productCode: row.product_code || '',
      productName: row.product_name || '',
      unitOfMeasure: row.unit_of_measure || null,
      openedAt: row.opened_at || null,
      motilOnHand,
      motilReserved: reservedMicros !== null ? fromMicros(reservedMicros) : null,
      bookSum: b && !b.hasInvalidDelta ? fromMicros(b.sumMicros) : null,
      bookDifference: onHandMicros !== null && b && !b.hasInvalidDelta ? fromMicros(onHandMicros - b.sumMicros) : null,
      bookLineCount,
      hasOpening: Boolean(b?.hasOpening),
      uniqueStockOk,
      balancesValid,
      bookConsistent,
      pendingQueueCount: q.count,
      pendingQueueQuantity: !q.invalidQty ? fromMicros(q.micros) : null,
      laudusOnHand,
      laudusState,
      laudusSkuCount: extIds.length,
      status,
    });
  }

  const ordered = sortAndSummarizeItems(items);
  return { summary: ordered.summary, items: ordered.items, source: { laudusSourceDateTo, laudusSyncedAt } };
}

function sortAndSummarizeItems(inputItems) {
  const rank = { book_out_of_sync: 0, verification_unstable: 1, pending_reconciliation: 2, ready_autonomous: 3 };
  const items = [...inputItems].sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || String(a.productCode).localeCompare(String(b.productCode)));
  const ready = items.filter((i) => i.status === 'ready_autonomous');
  return {
    items,
    summary: {
      openedCount: items.length,
      readyCount: ready.length,
      bookOutOfSyncCount: items.filter((i) => i.status === 'book_out_of_sync').length,
      verificationUnstableCount: items.filter((i) => i.status === 'verification_unstable').length,
      materialsWithPendingQueueCount: items.filter((i) => i.status === 'pending_reconciliation').length,
      readyAndLaudusAlignedCount: ready.filter((i) => i.laudusState === 'aligned').length,
      readyButLaudusDiffersCount: ready.filter((i) => i.laudusState !== 'aligned').length,
      laudusAlignedCount: items.filter((i) => i.laudusState === 'aligned').length,
      laudusDivergedCount: items.filter((i) => i.laudusState === 'diverged').length,
      notInLaudusCount: items.filter((i) => i.laudusState === 'not_in_laudus_002').length,
    },
  };
}

export function summarizeMotilAutonomyItems(items = []) {
  return sortAndSummarizeItems(Array.isArray(items) ? items : []);
}
