export const STALE_TIMER_MS = 12 * 60 * 60 * 1000;

export function isStaleWorkOrderTimer(value, nowMs = Date.now()) {
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) && nowMs - ms >= STALE_TIMER_MS;
}

const meterValue = (raw) => {
  const value = String(raw ?? '').trim().replace(',', '.');
  if (!value) return null;
  return /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : Number.NaN;
};

export function terrainMeterPatch(entry, exit) {
  const a = meterValue(entry), b = meterValue(exit);
  if (a === null || !Number.isFinite(a)) return { ok: false, error: 'Ingresa una lectura de entrada válida en horas.' };
  if (b !== null && (!Number.isFinite(b) || b < a)) return { ok: false, error: 'La lectura de salida no puede ser menor a la de entrada.' };
  return { ok: true, data: { meter_reading: a, meter_exit_reading: b, meter_unit: 'hours' } };
}

export function parseTimerRecoveryTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}
