import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import {
  eligibleReviewSources,
  REVIEW_MINES,
  summarizeAvailabilityReview,
  unavailableReview,
} from './reported-availability-review.mjs';
import type { ReviewRow, ReviewSource } from './reported-availability-review.mjs';

export async function loadAvailabilityReview(
  { supabase, organizationId }: OrganizationSuccessContext,
  { cutoff, includeEvidence = false }: { cutoff?: string; includeEvidence?: boolean } = {},
) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 29);

  const sourceColumns = 'id,mine,reported_date,status,is_current,source_manifest_id';
  const sourceResult = await supabase
    .from('maintenance_reported_availability_sources')
    .select(includeEvidence ? `${sourceColumns},source_file,source_sheet,source_url` : sourceColumns, { count: 'exact' })
    .eq('organization_id', organizationId)
    .in('mine', REVIEW_MINES)
    .gte('reported_date', start.toISOString().slice(0, 10))
    .lte('reported_date', today)
    .or('status.eq.review_required,and(status.eq.official_source,is_current.eq.true)')
    .order('id')
    .limit(500)
    .overrideTypes<ReviewSource[], { merge: false }>();
  if (sourceResult.error || sourceResult.count !== sourceResult.data?.length) {
    return { review: unavailableReview(), availableCutoffs: [] };
  }
  const sources = eligibleReviewSources(sourceResult.data ?? [], today);
  const availableCutoffs = [...new Set(sources.map(source => source.reported_date))].sort().reverse();
  const selectedDate = cutoff ?? availableCutoffs[0];
  const selected = sources.filter(source => source.reported_date === selectedDate);
  if (!selected.length) {
    return { review: summarizeAvailabilityReview([], [], today), availableCutoffs };
  }

  const rowColumns = 'id,source_id,evidence_role,canonical_asset_id,raw_asset_name,normalized_state,reconciliation_status,availability_classification,validation_status,source_payload,reconciliation_method';
  const rowResult = await supabase
    .from('maintenance_reported_availability_rows')
    .select(includeEvidence ? `${rowColumns},source_sheet,source_row,row_hash,updated_at` : rowColumns, { count: 'exact' })
    .eq('organization_id', organizationId)
    .in('source_id', selected.map(source => source.id))
    .order('source_sheet')
    .order('source_row')
    .order('id')
    .limit(750)
    .overrideTypes<ReviewRow[], { merge: false }>();
  if (rowResult.error || rowResult.count !== rowResult.data?.length) {
    return { review: unavailableReview(), availableCutoffs };
  }

  const visibleSources = sources.filter(source => source.reported_date <= selectedDate);
  return {
    review: summarizeAvailabilityReview(visibleSources, rowResult.data ?? [], today),
    availableCutoffs,
  };
}
