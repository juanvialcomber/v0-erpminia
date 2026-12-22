const depth = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

export function sampleBoxCoverage(sample, boxes, inventoryComplete) {
  const from = depth(sample.depth_from_m);
  const to = depth(sample.depth_to_m);
  if (from === null || to === null || to <= from) return { status: 'no_interval', spans: [] };
  const spans = boxes.flatMap(box => {
    const start = depth(box.from_m);
    const end = depth(box.to_m);
    if (start === null || end === null || end <= start) return [];
    const fromM = Math.max(from, start);
    const toM = Math.min(to, end);
    return fromM < toM ? [{ boxId: box.id, code: box.box_code, fromM, toM }] : [];
  }).sort((a, b) => a.fromM - b.fromM || a.toM - b.toM);
  let frontier = from;
  for (const span of spans) {
    if (span.fromM > frontier) break;
    frontier = Math.max(frontier, span.toM);
  }
  const status = frontier >= to ? 'complete' : !inventoryComplete ? 'unverified' : spans.length ? 'partial' : 'no_box';
  return { status, spans };
}
