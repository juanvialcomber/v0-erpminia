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
    return [{ person_id, full_name: row.full_name.trim() }];
  });
}

export function changeWorkOrderSupport(value, responsibleId, action, personId, personName) {
  const roster = readWorkOrderSupport(value);
  if (!isWorkOrderSupportId(personId)) return { ok: false, error: 'Selecciona una persona válida.' };
  const id = personId.toLowerCase();
  const exists = roster.some((entry) => entry.person_id === id);
  if (action === 'remove_support') return { ok: true, changed: exists, roster: roster.filter((entry) => entry.person_id !== id) };
  if (id === responsibleId?.toLowerCase()) return { ok: false, error: 'El responsable ya figura en la OT y no debe repetirse como apoyo.' };
  if (exists) return { ok: true, changed: false, roster };
  if (roster.length >= MAX_WORK_ORDER_SUPPORT) return { ok: false, error: 'La OT alcanzó el máximo de apoyos.' };
  if (typeof personName !== 'string' || !personName.trim()) return { ok: false, error: 'La persona no está disponible como apoyo.' };
  return { ok: true, changed: true, roster: [...roster, { person_id: id, full_name: personName.trim() }] };
}
