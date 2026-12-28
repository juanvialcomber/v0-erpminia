// A technical close is not a financial snapshot. The exact next sequence AND
// the immutable reconciliation receipt must match this closure and snapshot.
export function currentClosureSnapshot(snapshot, closure, reconciliation) {
  if (!snapshot || !closure?.payload?.technical_close) return snapshot || null;
  if (closure.payload.technical_close!==true) return null;
  const previous=closure.payload.previous_closure_sequence,sequence=snapshot.closure_sequence;
  const r=reconciliation?.payload;
  if (!Number.isSafeInteger(previous)||previous<0||!Number.isSafeInteger(sequence)||sequence!==previous+1||
      !closure.id||!snapshot.id||!r||String(r.close_event_id)!==String(closure.id)||
      r.result?.closure_sequence!==sequence||String(r.result?.snapshot_id)!==String(snapshot.id)) return null;
  return snapshot;
}
