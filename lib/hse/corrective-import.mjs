import { effectiveActionDay, validActionDay } from './corrective-action-summary.mjs';

export function readCorrectiveImportStatus(value) {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return undefined;
  if (['planned', 'planificada', 'planificado', 'pendiente', 'abierta', 'open'].includes(text)) return 'planned';
  if (['in_progress', 'en progreso', 'en_progreso', 'progreso'].includes(text)) return 'in_progress';
  if (['completed', 'cerrada', 'cerrado', 'closed', 'completada', 'completado'].includes(text)) return 'completed';
  if (['cancelled', 'cancelada', 'cancelado'].includes(text)) return 'cancelled';
  return null;
}

function identity(description, day) {
  const text = String(description ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
  return JSON.stringify([text, String(day ?? '').trim()]);
}

export async function importCorrectiveRows(rows, { resolveNc, loadExisting, save }) {
  const today = effectiveActionDay();
  const listByNc = new Map();
  const seenByNc = new Map();
  let created = 0;
  let updated = 0;
  let failed = 0;
  let unchanged = 0;
  let firstError;
  const reject = (message) => {
    failed += 1;
    firstError ??= message;
  };

  for (const row of rows) {
    if (!row.ncId && !row.ncNumber && !row.actionDescription && !row.scheduledCompletionDate && row.status === undefined && !row.actualCompletionDate) continue;
    const ncId = resolveNc(row);
    if (!ncId || !row.actionDescription) {
      reject('Hay filas sin una no conformidad identificada o sin descripción.');
      continue;
    }
    if (row.status === null) {
      reject('Hay un estado no admitido. Usa planned, in_progress, completed o cancelled. Verificar un cierre no es parte de esta importación.');
      continue;
    }
    if (!listByNc.has(ncId)) {
      const result = await Promise.resolve().then(() => loadExisting(ncId)).catch(() => null);
      const records = result?.data;
      listByNc.set(ncId, result?.complete === true && Array.isArray(records) &&
        result.total === records.length && records.every((item) => typeof item?.id === 'string' && item.id && typeof item.action_description === 'string')
        ? [...records] : null);
    }
    const list = listByNc.get(ncId);
    if (!list) {
      reject('No se pudo confirmar la lista completa o el último guardado para una no conformidad. No se escribieron más filas para ese caso.');
      continue;
    }
    const key = identity(row.actionDescription, row.scheduledCompletionDate);
    if (!seenByNc.has(ncId)) seenByNc.set(ncId, new Set());
    const seen = seenByNc.get(ncId);
    if (seen.has(key)) {
      reject('El archivo repite una acción con la misma fecha programada.');
      continue;
    }
    seen.add(key);
    const matches = list.filter((item) => identity(item.action_description, item.scheduled_completion_date) === key);
    if (matches.length > 1) {
      reject('Ya existen varias acciones con la misma descripción y fecha. No se sobrescribió ninguna.');
      continue;
    }
    const current = matches[0];
    const id = current?.id;
    const actual = row.actualCompletionDate?.trim();
    const actualDay = validActionDay(actual);
    const currentDay = validActionDay(current?.actual_completion_date);
    const nextStatus = row.status ?? current?.status ?? 'planned';
    if (['verified', 'verificada'].includes(String(current?.status ?? '').trim().toLowerCase())) {
      if (row.status !== undefined || (actual && (actualDay === null || actualDay !== currentDay))) {
        reject('La acción ya está verificada. La corrección de su estado o fecha requiere revisión.');
      } else {
        unchanged += 1;
      }
      continue;
    }
    if (actual && (actualDay === null || actualDay > today)) {
      reject('La fecha real de cierre debe ser válida, no futura y tener formato AAAA-MM-DD.');
      continue;
    }
    if (actualDay && !['completed', 'verified'].includes(nextStatus)) {
      reject('Solo se registra fecha real en una acción cerrada.');
      continue;
    }
    if (row.status === 'completed' && !actualDay && !(currentDay && currentDay <= today)) {
      reject('Para importar una acción como completada, indica su fecha real de cierre.');
      continue;
    }
    const payload = {
      nc_id: ncId,
      action_description: row.actionDescription,
      priority: row.priority,
      scheduled_completion_date: row.scheduledCompletionDate || null,
      ...(actualDay ? { actual_completion_date: actualDay } : {}),
      ...(row.status !== undefined ? { status: row.status } : {}),
    };
    const saved = await Promise.resolve().then(() => save(payload, id)).catch(() => null);
    if (typeof saved?.id !== 'string' || !saved.id || (id && saved.id !== id)) {
      listByNc.set(ncId, null);
      reject('No se pudo confirmar un guardado. Revisa la lista antes de reimportar.');
      continue;
    }
    if (id) updated += 1;
    else created += 1;
  }
  if (created + updated + failed + unchanged === 0) reject('El archivo no tiene filas para importar.');
  return { created, updated, failed, unchanged, firstError };
}
