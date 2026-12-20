export const STALE_TIMER_MS: number;
export function isStaleWorkOrderTimer(value: unknown, nowMs?: number): boolean;
type MeterError = { ok: false; field: 'entry' | 'exit'; error: string };
export function workOrderMeterPair(entry: unknown, exit: unknown):
  MeterError | { ok: true; entry: number; exit: number | null };
export function terrainMeterPatch(entry: string, exit: string, savedEntry?: unknown, savedExit?: unknown):
  MeterError | { ok: true; data: { meter_reading?: number; meter_exit_reading?: number; meter_unit: 'hours' } };
export function formatWorkOrderMeter(reading: unknown, unit?: string | null): string;
export function parseTimerRecoveryTimestamp(value: unknown): string | null;
