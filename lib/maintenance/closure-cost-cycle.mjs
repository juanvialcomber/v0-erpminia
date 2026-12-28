// A technical close records the last known cost cycle before completing.
// An older snapshot must never be presented as the cost of that close.
export function currentClosureSnapshot(snapshot, closure) {
  if (!snapshot || !closure?.payload?.technical_close) return snapshot || null;
  const previous = closure.payload.previous_closure_sequence;
  const sequence = snapshot.closure_sequence;
  if (!Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(sequence)) return null;
  return sequence > previous ? snapshot : null;
}
