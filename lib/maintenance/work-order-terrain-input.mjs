export const STALE_TIMER_MS = 12 * 60 * 60 * 1000;

export function isStaleWorkOrderTimer(value, nowMs = Date.now()) {
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) && nowMs - ms >= STALE_TIMER_MS;
}

const meterValue = (raw) => {
  if (raw == null) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return Number.NaN;
  const value = String(raw).trim().replace(',', '.');
  if (!value) return null;
  return /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : Number.NaN;
};

export function workOrderMeterPair(entry, exit) {
  const a = meterValue(entry), b = meterValue(exit);
  if (a === null || !Number.isFinite(a)) return { ok: false, field: 'entry', error: 'Ingresa una lectura de entrada válida en horas.' };
  if (b !== null && !Number.isFinite(b)) return { ok: false, field: 'exit', error: 'Ingresa una lectura de salida válida en horas.' };
  if (b !== null && b < a) return { ok: false, field: 'exit', error: 'La lectura de salida no puede ser menor a la de entrada.' };
  return { ok: true, entry: a, exit: b };
}

export function terrainMeterPatch(entry, exit, savedEntry, savedExit) {
  const pair = workOrderMeterPair(entry, exit);
  if (!pair.ok) return pair;
  if (pair.exit === null && meterValue(savedExit) !== null) {
    return { ok: false, field: 'exit', error: 'La salida ya está registrada. Corrige la lectura sin dejarla vacía.' };
  }
  return { ok: true, data: {
    ...(pair.entry !== meterValue(savedEntry) ? { meter_reading: pair.entry } : {}),
    ...(pair.exit !== null && pair.exit !== meterValue(savedExit) ? { meter_exit_reading: pair.exit } : {}),
    meter_unit: 'hours',
  } };
}

const hourFormat = new Intl.NumberFormat('es-CL', { useGrouping: false, maximumFractionDigits: 20 });
export function formatWorkOrderMeter(reading, unit) {
  const value = meterValue(reading);
  if (value === null || !Number.isFinite(value)) return 'Sin registro';
  const label = !unit || unit === 'hours' ? 'h' : unit === 'kilometers' ? 'km' : unit;
  return `${hourFormat.format(value)} ${label}`;
}

export function parseTimerRecoveryTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}
