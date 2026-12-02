// Search candidates only. Never classify, link or approve an observation here.
export function parseAvailabilityCandidateQuery(raw) {
  if (typeof raw !== 'string' || raw.length > 120) return null;
  const value = raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (value.length < 2 || value.length > 80 || !/^[\p{L}\p{N} -]+$/u.test(value)
    || !/[\p{L}\p{N}]/u.test(value)) return null;
  // No PostgREST delimiters, wildcards or escape characters are accepted.
  return value;
}

export function availabilityCandidateFilter(raw) {
  const value = parseAvailabilityCandidateQuery(raw);
  if (value === null) return null;
  return ['asset_code', 'name', 'license_plate']
    .map(field => `${field}.ilike.%${value}%`).join(',');
}

export const AVAILABILITY_CANDIDATE_LIMIT = 20;
