const santiagoDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
});
const hasText = (value) => typeof value === 'string' && value.trim() !== '';
const finiteCoordinate = (value) =>
  (typeof value === 'number' || (hasText(value) && /^[-+]?\d+(?:\.\d+)?$/.test(value.trim()))) &&
  Number.isFinite(Number(value));

function observationDay(value) {
  if (!hasText(value)) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  if (!observationDay(value.slice(0, 10))) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const parts = Object.fromEntries(santiagoDay.formatToParts(time).map(({ type, value: part }) => [type, part]));
  return [parts.year, parts.month, parts.day].join('-');
}

export function buildGeologySectorCoverage({ holes, readinessRows, sectors, holeCount, readinessCount, sectorCount }) {
  const bySector = new Map(sectors.map((sector) => [sector.id, sector]));
  const topology = new Map(readinessRows.map((row) => [row.drill_hole_id, row]));
  const groups = new Map();
  for (const hole of holes) {
    const sector = bySector.get(hole.mine_sector_id);
    const linked = Boolean(sector && hole.mine_source_id && sector.mine_source_id === hole.mine_source_id);
    const mineId = hole.mine_source_id || null;
    const key = JSON.stringify([mineId, linked ? sector.id : null]);
    let row = groups.get(key);
    if (!row) {
      row = { key, mineId, sector: linked ? sector.name : 'Sector no verificado',
        holes: 0, withCoordinates: 0, withTopographyReference: 0, withSource: 0,
        withVerifiedObservationDate: 0, latestObservation: null };
      groups.set(key, row);
    }
    row.holes++;
    if (finiteCoordinate(hole.collar_easting) && finiteCoordinate(hole.collar_northing) && hasText(hole.coordinate_reference)) row.withCoordinates++;
    if (Number(topology.get(hole.id)?.explicit_topography_rows) > 0) row.withTopographyReference++;
    if (hasText(hole.source_reference)) {
      row.withSource++;
      const date = [observationDay(hole.completed_at), observationDay(hole.start_at)].filter(Boolean).sort().at(-1);
      if (date) {
        row.withVerifiedObservationDate++;
        if (!row.latestObservation || date > row.latestObservation) row.latestObservation = date;
      }
    }
  }
  const complete = holeCount === holes.length && readinessCount === readinessRows.length && sectorCount === sectors.length &&
    holes.every((hole) => topology.has(hole.id));
  return { complete, rows: [...groups.values()] };
}
