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
  const fields = ['asset_code', 'name', 'license_plate'];
  const filterFor = (term) => 'or(' + fields
    .map(field => field + '.ilike.%' + term + '%')
    .join(',') + ')';
  const terms = value.split(' ');
  // A multiword query must match every term, while each term may match any
  // fixed canonical search field. The returned rows remain human-reviewed.
  return terms.length === 1
    ? fields.map(field => field + '.ilike.%' + value + '%').join(',')
    : 'and(' + terms.map(filterFor).join(',') + ')';
}

export const AVAILABILITY_CANDIDATE_LIMIT = 20;
