// Exact numeric strings from Postgres. Unknown and zero are separate.
function exact(value) {
  if (typeof value !== 'string' || !/^-?\d{1,15}(?:\.\d{1,6})?$/.test(value)) return null;
  const [integer, fraction = ''] = value.replace(/^-/, '').split('.');
  return BigInt(integer + fraction.padEnd(6, '0')) * (value.startsWith('-') ? BigInt(-1) : BigInt(1));
}

const unitKey = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const usableTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function compareCentralPilot(evidence) {
  const { laudus, physical, opening, motil, unavailable } = evidence;
  const hasLaudusPosition = Boolean(laudus && Number(laudus.positions) > 0);
  const physicalValue = exact(physical?.amount);
  const laudusValue = exact(laudus?.amount);
  const openingValue = exact(opening?.amount);
  const motilValue = exact(motil?.amount);
  let numbers = 'unknown';
  if (hasLaudusPosition && laudus.state === 'matched' && usableTimestamp(laudus.cutoff) &&
      usableTimestamp(physical?.at) && unitKey(laudus.unit) && unitKey(physical.unit) &&
      laudusValue !== null && physicalValue !== null) {
    numbers = unitKey(laudus.unit) !== unitKey(physical.unit) ? 'unit_mismatch'
      : laudusValue === physicalValue ? 'equal' : 'different';
  }

  if (unavailable.some(key => key !== 'voucherSource')) return { hasLaudusPosition, numbers, step: 'unavailable' };
  if (!physical || physicalValue === null) return { hasLaudusPosition, numbers, step: opening || motil ? 'check_records' : 'count' };
  if (physical.decision === 'recount_required') return { hasLaudusPosition, numbers, step: 'recount' };
  if (!opening && !motil) return { hasLaudusPosition, numbers, step: 'opening' };
  if (!opening || !motil || !opening.countId || opening.countId !== motil.countId || openingValue === null || motilValue === null ||
      !unitKey(opening.unit) || unitKey(opening.unit) !== unitKey(motil.unit)) {
    return { hasLaudusPosition, numbers, step: 'check_records' };
  }
  if (opening.countId !== physical.id) return { hasLaudusPosition, numbers, step: 'new_count' };
  if (openingValue !== physicalValue || unitKey(opening.unit) !== unitKey(physical.unit) || physical.decision !== 'approved_for_opening') {
    return { hasLaudusPosition, numbers, step: 'check_records' };
  }
  return { hasLaudusPosition, numbers, step: 'ledger' };
}
