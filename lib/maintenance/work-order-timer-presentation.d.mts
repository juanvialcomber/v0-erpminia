export function workOrderTimerPresentation(totalSeconds: number, timerStatus: string, timerStartedAt: string | null, nowMs?: number): {
  consolidatedSeconds: number | null;
  runningSeconds: number | null;
  stale: boolean;
  pendingReview: boolean;
  liveEstimate: boolean;
  displaySeconds: number | null;
};
