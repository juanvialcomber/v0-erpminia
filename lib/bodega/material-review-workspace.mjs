// Pure presentation helpers: selection and drafts stay bound to the review ID.
export function filterMaterialReviews(rows, search) {
  const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  const query=normalize(search);
  return query ? rows.filter(row=>normalize([row.sku,row.description].join(' ')).includes(query)) : rows;
}
export function resolveMaterialReview(rows, selectedId) {
  return selectedId ? rows.find(row=>row.id===selectedId) ?? null : rows[0] ?? null;
}
export function materialReviewReason(draft, reviewId) {
  return draft?.reviewId===reviewId ? draft.text : '';
}
const normalizedUuid = value => typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  ? value.toLowerCase() : null;

export function materialReviewFocus(reviewId,productId) {
  const review=normalizedUuid(reviewId),product=normalizedUuid(productId);
  return review&&product?{reviewId:review,productId:product}:null;
}

export function materialCaseHref(reviewId,productId) {
  const focus=materialReviewFocus(reviewId,productId);
  return focus?'/dashboard/bodega/conciliar?reviewId='+focus.reviewId+'&productId='+focus.productId:null;
}

export function materialCountHref(productId,reviewId) {
  const product=normalizedUuid(productId),review=normalizedUuid(reviewId);
  return product?'/dashboard/bodega/conteo-motil?productId='+product+(review?'&reviewId='+review:''):null;
}
