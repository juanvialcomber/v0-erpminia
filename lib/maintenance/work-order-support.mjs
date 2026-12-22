import { parseWorkOrderSupportHours } from './work-order-person-hours.mjs';

export const MAX_WORK_ORDER_SUPPORT = 32;
export const isWorkOrderSupportId = (id) => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

export function readWorkOrderSupport(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.flatMap((row) => {
    if (!isWorkOrderSupportId(row?.person_id) || typeof row.full_name !== 'string' || !row.full_name.trim()) return [];
    const person_id = row.person_id.toLowerCase();
    if (seen.has(person_id)) return [];
    seen.add(person_id);
    const worked_hours = parseWorkOrderSupportHours(row.worked_hours);
    return [{ person_id, full_name: row.full_name.trim(), ...(worked_hours === null ? {} : { worked_hours }) }];
  });
}

export function changeWorkOrderSupport(value, responsibleId, action, personId, personName, hours) {
  const roster = readWorkOrderSupport(value);
  if (!isWorkOrderSupportId(personId)) return { ok: false, error: 'Selecciona una persona válida.' };
  const id = personId.toLowerCase();
  const existing = roster.find((entry) => entry.person_id === id);
  const worked_hours = parseWorkOrderSupportHours(hours);
  if (hours !== undefined && worked_hours === null) return { ok: false, error: 'Ingresa horas mayores que cero, con hasta dos decimales.' };
  if (action === 'remove_support') {
    if (existing?.worked_hours !== undefined) return { ok: false, error: 'No puedes quitar un apoyo que ya tiene horas registradas.' };
    return { ok: true, changed: Boolean(existing), roster: roster.filter((entry) => entry.person_id !== id) };
  }
  if (id === responsibleId?.toLowerCase()) return { ok: false, error: 'El responsable ya figura en la OT y no debe repetirse como apoyo.' };
  if (action === 'set_support_hours') {
    if (!existing || worked_hours === null) return { ok: false, error: 'Selecciona un apoyo e indica sus horas trabajadas.' };
    return { ok: true, changed: existing.worked_hours !== worked_hours, roster: roster.map(entry =>
      entry.person_id === id ? { ...entry, worked_hours } : entry) };
  }
  if (existing) {
    if (worked_hours !== null && existing.worked_hours !== worked_hours) {
      return { ok: false, error: 'El apoyo ya existe. Guarda sus horas en la fila de esa persona.' };
    }
    return { ok: true, changed: false, roster };
  }
  if (roster.length >= MAX_WORK_ORDER_SUPPORT) return { ok: false, error: 'La OT alcanzó el máximo de apoyos.' };
  if (typeof personName !== 'string' || !personName.trim()) return { ok: false, error: 'La persona no está disponible como apoyo.' };
  return { ok: true, changed: true, roster: [...roster, { person_id: id, full_name: personName.trim(), ...(worked_hours === null ? {} : { worked_hours }) }] };
}
