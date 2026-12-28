import { isStaleWorkOrderTimer } from './work-order-terrain-input.mjs';

// Presentation only: a long-running segment is never part of the consolidated total.
export function workOrderTimerPresentation(totalSeconds, timerStatus, timerStartedAt, nowMs = Date.now()) {
  const consolidatedSeconds = typeof totalSeconds === 'number' && Number.isFinite(totalSeconds) && totalSeconds >= 0
    ? Math.floor(totalSeconds) : null;
  const startMs = typeof timerStartedAt === 'string' ? Date.parse(timerStartedAt) : Number.NaN;
  const running = timerStatus === 'running';
  const hasStart = running && Number.isFinite(startMs) && Number.isFinite(nowMs) && nowMs >= startMs;
  const runningSeconds = hasStart ? Math.floor((nowMs - startMs) / 1000) : null;
  const stale = hasStart && isStaleWorkOrderTimer(timerStartedAt, nowMs);
  const pendingReview = running && (!hasStart || stale);
  const liveEstimate = running && hasStart && !stale;
  return {
    consolidatedSeconds, runningSeconds, stale, pendingReview, liveEstimate,
    displaySeconds: liveEstimate && consolidatedSeconds !== null
      ? consolidatedSeconds + runningSeconds : consolidatedSeconds,
  };
}
