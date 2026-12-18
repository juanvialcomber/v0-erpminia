export const STALE_TIMER_MS: number;
export function isStaleWorkOrderTimer(value: unknown, nowMs?: number): boolean;
export function terrainMeterPatch(entry: string, exit: string):
  | { ok: false; error: string }
  | { ok: true; data: { meter_reading: number; meter_exit_reading: number | null; meter_unit: 'hours' } };
export function parseTimerRecoveryTimestamp(value: unknown): string | null;
