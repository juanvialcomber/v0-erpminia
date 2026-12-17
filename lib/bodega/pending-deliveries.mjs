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
      deliveredAt: row.created_at,
    };
  });
}
