function toCentihours(input) {
  if (typeof input !== 'number' && typeof input !== 'string') return null;
  const s = String(input).trim().replace(',', '.');
  if (!/^\d{1,4}(?:\.\d{1,2})?$/.test(s)) return null;
  const hours = Number(s);
  return hours > 0 && hours <= 1000 ? Math.round(hours * 100) : null;
}
export function parseWorkOrderSupportHours(input) {
  const units = toCentihours(input);
  return units === null ? null : units / 100;
}

// Use canonical labor entries where present, never add a manual fallback on
// top of them for the same person. Preserve any additional recorded workers.
function dbCentihours(input) {
  if (typeof input !== 'number' && typeof input !== 'string') return null;
  const raw = String(input).trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 1000) return null;
  return Math.round(n * 100);
}

export function summarizeWorkOrderPersonHours({ responsibleId, responsibleName, actualHours, support, labor }) {
  const participants = new Map();
  const key = id => typeof id === 'string' ? id.toLowerCase() : '';
  if (key(responsibleId)) participants.set(key(responsibleId), { id: key(responsibleId), name: responsibleName || 'Responsable', role: 'responsible', fallback: dbCentihours(actualHours), recorded: 0, hasRecorded: false, open: false });
  for (const person of support || []) {
    const id = key(person.person_id);
    if (!id || participants.has(id)) continue;
    participants.set(id, { id, name: person.full_name, role: 'support', fallback: dbCentihours(person.worked_hours), recorded: 0, hasRecorded: false, open: false });
  }
  for (const record of labor || []) {
    const id = key(record.technician_id) || (record.id ? 'legacy-entry:'+record.id : '');
    if (!id) continue;
    if (!participants.has(id)) participants.set(id, { id, name: record.technician_name || 'Persona sin identificar', role: 'labor', fallback: null, recorded: 0, hasRecorded: false, open: false });
    const row = participants.get(id);
    if (record.ended_at == null) row.open = true;
    else { const h = dbCentihours(record.hours); if (h !== null) { row.recorded += h; row.hasRecorded = true; } }
  }
  let total = 0, pending = 0;
  const rows = [...participants.values()].map(row => {
    const units = row.hasRecorded ? row.recorded : (row.open ? null : row.fallback);
    if (units) total += units;
    if (units === null || row.open) pending += 1;
    return { id: row.id, name: row.name, role: row.role, hours: units === null ? null : units / 100, pending: units === null || row.open, source: row.recorded ? 'labor' : units === null ? 'missing' : 'reported' };
  });
  return { rows, total: total / 100, pending, hasHours: total > 0 };
}
