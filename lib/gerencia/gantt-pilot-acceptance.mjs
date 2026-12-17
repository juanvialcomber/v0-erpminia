export const pilotAcceptanceGuides = {
  bodega: {
    stage: 'Piloto BOD-01',
    action: 'Para el primer material, enlaza el conteo, la apertura y el efecto del vale en el libro. Si queda pendiente, déjalo indicado.',
    evidence: 'Para evaluar Bodega: 10–15 materiales por OT con recepción, reserva, entrega efectiva y saldo trazables.',
    href: '/dashboard/bodega/conciliar',
    link: 'Abrir conciliación de Bodega',
  },
  compras: {
    stage: 'Piloto COM-02',
    action: 'Toma una OC operativa y verifica la recepción y la entrega al trabajo que originó la solicitud.',
    evidence: 'Enlaza solicitud, OC, recepción de Bodega, vale y OT; documenta diferencias de cantidades o unidades.',
    href: '/dashboard/compras/flujo',
    link: 'Abrir flujo de Compras',
  },
  finanzas: {
    stage: 'Piloto FIN-02',
    action: 'Toma una OC y verifica factura, pago y saldo sin dar por confirmada la recepción.',
    evidence: 'Enlaza OC, recepción, factura, comprobante de pago y saldo. Lo informado por Laudus no sustituye la conciliación bancaria.',
    href: '/dashboard/finanzas/compras',
    link: 'Abrir trazabilidad de Compras en Finanzas',
  },
};

export function summarizeCentralPilotOpenings(positions, openings) {
  const unavailable = { state: 'unavailable', count: null };
  if (!Array.isArray(positions) || !Array.isArray(openings) || positions.length > 100 || openings.length > 100) return unavailable;
  const byProduct = new Map();
  const seenCounts = new Set();
  for (const row of positions) {
    if (!row.canonical_product_id || !row.count_id || byProduct.has(row.canonical_product_id) || seenCounts.has(row.count_id)) return unavailable;
    byProduct.set(row.canonical_product_id, row.count_id);
    seenCounts.add(row.count_id);
  }
  const corroborated = new Set();
  for (const row of openings) {
    if (!row.canonical_product_id || !row.count_id || byProduct.get(row.canonical_product_id) !== row.count_id ||
        corroborated.has(row.canonical_product_id)) return unavailable;
    corroborated.add(row.canonical_product_id);
  }
  // An activated position without the matching immutable opening is not evidence.
  if (corroborated.size !== byProduct.size) return unavailable;
  return { state: 'available', count: corroborated.size };
}

export function areaAcceptanceCapability(unit, enabled, reviewable) {
  if (!Array.isArray(enabled)) return 'unknown';
  if (!enabled.includes(unit)) return 'not_enabled';
  return reviewable.includes(unit) ? 'can_review' : 'read_only';
}
