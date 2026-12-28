export const TESTIGOTECA_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function boxCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9._/-]{0,47}$/.test(code) ? code : null;
}
// Field labels may contain literal spaces; physical box labels may not.
export function holeSearch(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._/ -]{0,47}$/.test(code) ? code : null;
}
function boundedText(value, min, max) {
  const s = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return s.length >= min && s.length <= max ? s : null;
}
function metric(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const s = String(value).trim().replace(',', '.');
  if (!/^\d{1,6}(?:\.\d{1,3})?$/.test(s)) return null;
  const n = Number(s);
  return n <= 100000 ? n : null;
}
function positiveInteger(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (!/^[1-9]\d{0,5}$/.test(String(value))) return null;
  const n = Number(value);
  return n <= 100000 ? n : null;
}

export function testigotecaAction(input) {
  const location = boundedText(input?.location, 2, 140);
  const reason = boundedText(input?.reason, 3, 300);
  if (!location || !reason) return null;
  if (input?.action === 'receive') {
    const code = boxCode(input.code), number = positiveInteger(input.number);
    const from = metric(input.from), to = metric(input.to);
    if (!TESTIGOTECA_UUID.test(input.holeId || '') || !code || !number || from === null || to === null || to <= from) return null;
    return { action: 'receive', holeId: input.holeId, code, number, from, to, location, reason };
  }
  if (input?.action === 'relocate') {
    const version = positiveInteger(input.version);
    if (!TESTIGOTECA_UUID.test(input.boxId || '') || !version) return null;
    return { action: 'relocate', boxId: input.boxId, version, location, reason };
  }
  return null;
}
