type GeographyHole = { id: string; mine_source_id: string | null; mine_sector_id: string | null; collar_easting: number | string | null; collar_northing: number | string | null; coordinate_reference: string | null; start_at: string | null; completed_at: string | null; source_reference: string | null };
export function buildGeologySectorCoverage(input: {
  holes: GeographyHole[];
  readinessRows: Array<{ drill_hole_id: string; explicit_topography_rows: number | null }>;
  sectors: Array<{ id: string; mine_source_id: string | null; name: string }>;
  holeCount: number | null; readinessCount: number | null; sectorCount: number | null;
}): { complete: boolean; rows: Array<{ key: string; mineId: string | null; sector: string; holes: number; withCoordinates: number; withTopographyReference: number; withSource: number; withVerifiedObservationDate: number; latestObservation: string | null }> };
