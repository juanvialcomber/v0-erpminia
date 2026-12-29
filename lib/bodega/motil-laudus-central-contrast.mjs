// Pure read-only contrast between MOTIL Central 002 opened stock and Laudus warehouse 002.
export const CONTRAST_TOLERANCE = 1e-6;

const num = (v) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const maxIso = (a, b) => (!a ? b || null : !b ? a : a >= b ? a : b);

export const CONTRAST_STATES = Object.freeze([
  'all',
  'diverged',
  'aligned',
  'not_in_laudus_002',
  'book_out_of_sync',
]);

export function buildMotilLaudusContrast({
  openedRows = [],
  mappingRows = [],
  stockRows = [],
  bookRows = [],
  bookComplete = true,
  tolerance = CONTRAST_TOLERANCE,
} = {}) {
  const extByCanonical = new Map();
  for (const row of mappingRows) {
    if (!row?.canonical_product_id || !row?.external_id) continue;
    const id = String(row.canonical_product_id);
    const ext = String(row.external_id);
    if (!extByCanonical.has(id)) extByCanonical.set(id, new Set());
    extByCanonical.get(id).add(ext);
  }

  const stockByExt = new Map();
  let laudusSourceDateTo = null;
  let laudusSyncedAt = null;
  for (const row of stockRows) {
    const ext = String(row?.product_external_id || '').trim();
    if (!ext) continue;
    const prev = stockByExt.get(ext) || { quantity: 0, rows: 0, sourceDateTo: null };
    prev.quantity = round6(prev.quantity + num(row.stock));
    prev.rows += 1;
    prev.sourceDateTo = maxIso(prev.sourceDateTo, row.source_date_to || null);
    stockByExt.set(ext, prev);
    laudusSourceDateTo = maxIso(laudusSourceDateTo, row.source_date_to || null);
    laudusSyncedAt = maxIso(laudusSyncedAt, row.synced_at || null);
  }

  const bookByCanonical = new Map();
  for (const row of bookRows) {
    if (!row?.canonical_product_id) continue;
    const id = String(row.canonical_product_id);
    const entry = bookByCanonical.get(id) || { delta: 0, delivered: 0, rows: 0 };
    const delta = num(row.quantity_delta);
    entry.delta = round6(entry.delta + delta);
    if (row.movement_kind === 'delivery') entry.delivered = round6(entry.delivered + Math.max(0, -delta));
    entry.rows += 1;
    bookByCanonical.set(id, entry);
  }

  const items = openedRows.map((row) => {
    const id = String(row.canonical_product_id);
    const onHand = round6(num(row.quantity_on_hand));
    const reserved = round6(num(row.quantity_reserved));
    const available = round6(num(row.quantity_available));
    const extIds = [...(extByCanonical.get(id) || [])].sort();

    let laudusQuantity = 0;
    let foundPosition = false;
    let itemSourceDateTo = null;
    for (const ext of extIds) {
      const pos = stockByExt.get(ext);
      if (!pos || pos.rows === 0) continue;
      foundPosition = true;
      laudusQuantity = round6(laudusQuantity + pos.quantity);
      itemSourceDateTo = maxIso(itemSourceDateTo, pos.sourceDateTo);
    }

    const laudusOnHand = foundPosition ? laudusQuantity : null;
    const difference = laudusOnHand === null ? null : round6(onHand - laudusOnHand);
    const status = laudusOnHand === null
      ? 'not_in_laudus_002'
      : Math.abs(difference) <= tolerance ? 'aligned' : 'diverged';

    const book = bookByCanonical.get(id);
    const bookDelta = bookComplete ? round6(book?.delta || 0) : null;
    const bookState = !bookComplete
      ? 'unknown'
      : Math.abs(bookDelta - onHand) <= tolerance ? 'consistent' : 'out_of_sync';

    return {
      canonicalProductId: id,
      productCode: row.product_code || '',
      productName: row.product_name || '',
      unitOfMeasure: row.unit_of_measure || null,
      motilOnHand: onHand,
      motilReserved: reserved,
      motilAvailable: available,
      motilDelivered: round6(book?.delivered || 0),
      laudusOnHand,
      laudusExternalIds: extIds,
      laudusSkuCount: extIds.length,
      mappingState: extIds.length === 0 ? 'unmapped' : extIds.length > 1 ? 'multiple_skus' : 'mapped',
      difference,
      status,
      bookState,
      bookDelta,
      laudusSourceDateTo: itemSourceDateTo,
      openedAt: row.opened_at || null,
    };
  }).sort((a, b) => a.productCode.localeCompare(b.productCode, 'es') || a.canonicalProductId.localeCompare(b.canonicalProductId));

  const summary = {
    openedCount: items.length,
    comparedCount: items.filter((i) => i.laudusOnHand !== null).length,
    alignedCount: items.filter((i) => i.status === 'aligned').length,
    divergedCount: items.filter((i) => i.status === 'diverged').length,
    notInLaudusCount: items.filter((i) => i.status === 'not_in_laudus_002').length,
    bookOutOfSyncCount: items.filter((i) => i.bookState === 'out_of_sync').length,
    bookUnknownCount: items.filter((i) => i.bookState === 'unknown').length,
    totalMotilOnHand: round6(items.reduce((s, i) => s + i.motilOnHand, 0)),
    totalMotilReserved: round6(items.reduce((s, i) => s + i.motilReserved, 0)),
    totalMotilAvailable: round6(items.reduce((s, i) => s + i.motilAvailable, 0)),
    totalMotilDelivered: round6(items.reduce((s, i) => s + i.motilDelivered, 0)),
    totalLaudusKnownOnHand: round6(items.reduce((s, i) => s + (i.laudusOnHand ?? 0), 0)),
  };

  return { items, summary, laudusSourceDateTo, laudusSyncedAt };
}

export function filterContrastItems(items, { state = 'all', q = '' } = {}) {
  const needle = String(q || '').trim().toLowerCase();
  return items.filter((item) => {
    if (state === 'book_out_of_sync' && item.bookState !== 'out_of_sync') return false;
    else if (state !== 'all' && state !== 'book_out_of_sync' && item.status !== state) return false;
    if (needle && !`${item.productCode} ${item.productName}`.toLowerCase().includes(needle)) return false;
    return true;
  });
}
