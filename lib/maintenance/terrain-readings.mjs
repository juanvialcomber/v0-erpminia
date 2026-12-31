export const UNITS = ['h', 'km', 'annual'];
export const CONDITIONS = ['normal', 'defective', 'replaced', 'inaccessible', 'not_applicable'];
export const STATES = ['operative', 'observations', 'out_of_service', 'reserve'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = v => typeof v === 'string' && UUID.test(v);
export function normalizeSearch(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}
export function qrAssetId(raw, origin) {
  if (typeof raw !== 'string') return null;
  if (raw.startsWith('MOTIL-ASSET:')) {
    const id = raw.slice(12);
    return isUuid(id) ? id.toLowerCase() : null;
  }
  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin || url.search || url.hash) return null;
    const match = /^\/dashboard\/mantenimiento\/(?:equipos|vehiculos)\/([^/]+)\/ficha$/.exec(url.pathname);
    return match && isUuid(match[1]) ? match[1].toLowerCase() : null;
  } catch { return null; }
}
export function parseReading(input, now = Date.now()) {
  if (!input || typeof input !== 'object' || !isUuid(input.id) || !isUuid(input.assetId) ||
      typeof input.scope !== 'string' || !UNITS.includes(input.unit) || !CONDITIONS.includes(input.condition) ||
      !STATES.includes(input.state) || typeof input.capturedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.capturedAt)) return null;
  const stamp = Date.parse(input.capturedAt);
  if (!Number.isFinite(stamp) || stamp > now + 300000 || new Date(stamp).toISOString() !== input.capturedAt) return null;
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';
  if (notes.length > 1000) return null;
  const usesNumber = input.unit !== 'annual' && ['normal', 'replaced'].includes(input.condition);
  if ((input.unit === 'annual') !== (input.condition === 'not_applicable')) return null;
  const raw = input.value;
  let value = null;
  if (usesNumber) {
    if (typeof raw !== 'string' || !/^\d{1,9}(?:[,.]\d{1,2})?$/.test(raw.trim())) return null;
    value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value)) return null;
  } else if (raw !== null && raw !== '') return null;
  if ((input.condition !== 'normal' && input.condition !== 'not_applicable' || input.state !== 'operative') && !notes) return null;
  return {id:input.id.toLowerCase(),assetId:input.assetId.toLowerCase(),scope:input.scope,unit:input.unit,
    condition:input.condition,state:input.state,capturedAt:input.capturedAt,value,notes};
}
export function reviewFlags(reading, prior, knownUnits) {
  const result = [];
  if (reading.unit !== 'annual' && !knownUnits.includes(reading.unit)) result.push('unit_without_reference');
  if (reading.unit === 'annual' && knownUnits.length) result.push('annual_with_meter_reference');
  if (reading.condition !== 'normal' && reading.condition !== 'not_applicable') result.push('meter_condition');
  if (reading.state !== 'operative') result.push('operational_state');
  if (prior && reading.value !== null) {
    if (reading.value < Number(prior.value)) result.push('meter_decrease');
    if (reading.value === Number(prior.value)) result.push('meter_unchanged');
    if (Date.parse(reading.capturedAt) <= Date.parse(prior.recordedAt)) result.push('older_or_same_capture');
  }
  return result;
}
export function sameSubmission(row, value) {
  return row?.canonical_asset_id === value.assetId && row.unit === value.unit &&
    (row.meter_value == null ? null : Number(row.meter_value)) === value.value &&
    row.condition === value.condition && row.operational_state === value.state && row.notes === value.notes &&
    Date.parse(row.captured_at) === Date.parse(value.capturedAt);
}

// Transport acknowledgments, not review decisions, retire a local capture.
// A failed or mismatched response never discards evidence.
export async function syncTerrainQueue(items,scope,{isCurrent,send,remove}) {
  let count=0,blocked=0;
  for(const item of items) {
    if(!isCurrent()||item.scope!==scope)break;
    const result=await send(item);
    if(result.ok&&result.receipt?.id===item.id&&result.receipt?.canonical_asset_id===item.assetId) {
      await remove(scope,item.id);
      count++;
    } else {
      blocked++;
      if([401,403,429].includes(result.status)||result.status>=500)break;
    }
  }
  return {count,blocked};
}
