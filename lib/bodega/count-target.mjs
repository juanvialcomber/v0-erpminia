/** A deep link may focus the blank physical-count form, not submit it. */
export function exactCountTarget(targetId, canCount, products, previouslyOpened) {
  if (!targetId || canCount !== true || previouslyOpened === targetId || !Array.isArray(products) || products.length !== 1) return null;
  return products[0]?.canonical_product_id === targetId ? products[0] : null;
}
