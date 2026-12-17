import {readGanttExceptionOrigin} from './gantt-exception-origin.mjs';

export const GANTT_EVIDENCE_LIMIT = 50;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function readGanttCreationEvidence(reference, value) {
  const origin = readGanttExceptionOrigin(reference);
  if (!origin || !value || value.version !== 1 || value.day !== origin.day ||
      value.code !== origin.code || typeof value.capturedAt !== 'string' ||
      !Number.isFinite(Date.parse(value.capturedAt)) || !Number.isSafeInteger(value.total) ||
      value.total < 1 || !Array.isArray(value.ids) ||
      value.ids.length !== Math.min(GANTT_EVIDENCE_LIMIT, value.total) ||
      !value.ids.every(id => typeof id === 'string' && uuid.test(id)) ||
      new Set(value.ids).size !== value.ids.length) return null;
  return {version:1, code:origin.code, day:origin.day, capturedAt:value.capturedAt, total:value.total, ids:[...value.ids]};
}

export function makeGanttCreationEvidence(reference, capturedAt, total, rows) {
  const origin = readGanttExceptionOrigin(reference);
  if (!origin || !Array.isArray(rows)) return null;
  return readGanttCreationEvidence(reference, {version:1, code:origin.code, day:origin.day,
    capturedAt, total, ids:rows.map(row => row?.id)});
}

// Only a missing named column means this deployment has not enabled capture.
// Never retry an insert after errors that could have occurred after a write.
export function isGanttCreationEvidenceColumnMissing(error) {
  return ['42703', 'PGRST204'].includes(error?.code) &&
    /\bgantt_creation_evidence\b/.test(error?.message ?? '');
}
