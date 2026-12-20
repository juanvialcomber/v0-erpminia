import { parseVoucherFolio } from './voucher-queue.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PENDING_DELIVERY_PAGE_SIZE = 10;

export function pendingDeliveryFilters(params) {
  const ids = params.getAll('productId');
  const pages = params.getAll('page');
  if (ids.length > 1 || (ids.length && !UUID.test(ids[0]))
      || pages.length > 1 || (pages.length && !/^(0|[1-9]\d{0,5})$/.test(pages[0]))) return null;
  return { productId: ids[0]?.toLowerCase() ?? null, page: Number(pages[0] ?? 0) };
}

export function pendingDeliveryEvidence(rows, products) {
  const productById = new Map(products.map(product => [product.id, product]));
  return rows.map(row => {
    const product = productById.get(row.canonical_product_id);
    return {
      id: row.id,
      productId: row.canonical_product_id,
      folio: parseVoucherFolio(row.voucher?.folio),
      sku: product?.product_code ?? null,
      productName: product?.name ?? null,
      canCount: product?.is_active === true && product?.validation_status === 'valid'
        && Boolean(product?.product_code?.trim() && product?.unit?.trim()),
      quantity: row.quantity,
      unit: row.unit,
      recordedAt: row.created_at,
    };
  });
}

// Timestamps are records, not proof of when the physical handoff occurred.
export function pendingOpeningContext(deliveries, openings) {
  const openingsByProduct = new Map();
  for (const opening of openings ?? []) {
    const matches = openingsByProduct.get(opening.canonical_product_id) ?? [];
    matches.push(opening);
    openingsByProduct.set(opening.canonical_product_id, matches);
  }
  const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  return deliveries.map(delivery => {
    const matches = openingsByProduct.get(delivery.productId) ?? [];
    if (openings == null || matches.length > 1)
      return { ...delivery, opening: { timing: 'unverified', countRegisteredAt: null, publishedAt: null } };
    const [match] = matches;
    if (!match) return { ...delivery, opening: { timing: 'no_opening', countRegisteredAt: null, publishedAt: null } };
    const publishedAt = validDate(match.publishedAt) ? match.publishedAt : null;
    const count = match.count;
    const exactCount = count?.id === match.count_id && count?.canonical_product_id === delivery.productId
      && count?.organization_id === match.organization_id && count?.warehouse_id === match.warehouse_id;
    const countRegisteredAt = exactCount && validDate(count.counted_at) ? count.counted_at : null;
    const recorded = Date.parse(delivery.recordedAt);
    const counted = Date.parse(countRegisteredAt);
    const published = Date.parse(publishedAt);
    let timing = 'unclear';
    if (Number.isFinite(recorded) && counted <= published) {
      if (recorded < counted) timing = 'before_count';
      else if (recorded > published) timing = 'after_opening';
      else if (recorded > counted && recorded < published) timing = 'between';
    }
    return { ...delivery, opening: { timing, countRegisteredAt, publishedAt } };
  });
}
