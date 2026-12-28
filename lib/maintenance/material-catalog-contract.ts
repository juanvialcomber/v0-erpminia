// Shared product identity and reference-evidence contract for OT planning.
// Neither a Laudus reference nor a missing observation is physical free stock.
export type MaterialCatalogItem = {
  productId: string;
  productCode: string | null;
  productName: string | null;
  family: string | null;
  unit: string | null;
  observedLaudusQuantity: number | null;
  stockReconciliationState: string | null;
  stockSourceDate: string | null;
  stockSyncedAt: string | null;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const optionalText = (value: unknown) => typeof value === 'string' ? value : null;

export function parseMaterialCatalog(payload: unknown): { rows: MaterialCatalogItem[]; invalid: boolean } {
  if (!isObject(payload) || !Array.isArray(payload.rows)) return { rows: [], invalid: true };
  const rows: MaterialCatalogItem[] = [];
  const seen = new Set<string>();
  for (const item of payload.rows) {
    if (!isObject(item) || typeof item.productId !== 'string' || !item.productId.trim() || seen.has(item.productId)) {
      return { rows: [], invalid: true };
    }
    seen.add(item.productId);
    const quantity = item.observedLaudusQuantity;
    const state = optionalText(item.stockReconciliationState);
    rows.push({
      productId: item.productId,
      productCode: optionalText(item.productCode),
      productName: optionalText(item.productName),
      family: optionalText(item.family),
      unit: optionalText(item.unit),
      observedLaudusQuantity: payload.stockEvidenceAvailable === false || state === 'source_unavailable' ||
        state === 'review_identity_conflict' || typeof quantity !== 'number' || !Number.isFinite(quantity) ? null : quantity,
      stockReconciliationState: payload.stockEvidenceAvailable === false ? 'source_unavailable' : state,
      stockSourceDate: optionalText(item.stockSourceDate),
      stockSyncedAt: optionalText(item.stockSyncedAt),
    });
  }
  return { rows, invalid: false };
}

export function materialReferenceLabel(item: MaterialCatalogItem): string {
  if (item.stockReconciliationState === 'source_unavailable') return 'Referencia Laudus no disponible';
  if (item.stockReconciliationState === 'review_identity_conflict') return 'Referencia Laudus en revisión de identidad';
  if (item.observedLaudusQuantity === null) return 'Sin referencia Laudus verificada';
  return 'Referencia Laudus Central (002): ' + item.observedLaudusQuantity.toLocaleString('es-CL') + ' ' + (item.unit || 'unid.');
}
