// Read-only bridge from the existing daily availability staging to Equipo 360.
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';

const WINDOW_DAYS = 90;
const HISTORY_LIMIT = 12;
const SOURCE_LIMIT = 500;
const ROW_LIMIT = 200;

type ReportSource = {
  id: string;
  organization_id: string;
  mine: string;
  reported_date: string;
  source_manifest_id: string | null;
  source_file: string;
  source_url: string | null;
  status: string;
  is_current: boolean;
};
type ReportRow = {
  id: string;
  organization_id: string;
  source_id: string;
  canonical_asset_id: string | null;
  evidence_role: string;
  reconciliation_status: string;
  validation_status: string;
  raw_status: string | null;
  meter_unit: string | null;
  meter_value: number | string | null;
  detail: string | null;
  work_performed: string | null;
  part_required: string | null;
  source_sheet: string;
  source_row: number;
};
export type AssetDailyReport = {
  id: string;
  date: string;
  mine: string;
  file: string;
  sheet: string;
  row: number;
  messageUrl: string | null;
  reportedStatus: string | null;
  meterValue: number | string | null;
  meterUnit: string | null;
  detail: string | null;
  workPerformed: string | null;
  partRequired: string | null;
  review: 'validated_report' | 'review_required' | 'conflict';
};
export type AssetDailyReports = {
  state: 'available' | 'empty' | 'unavailable';
  from: string;
  through: string;
  total: number | null;
  latestDate: string | null;
  latestConflict: boolean;
  rows: AssetDailyReport[];
};
function sourceUrl(value: string | null) {
  try {
    const url = new URL(value ?? '');
    return url.origin === 'https://mail.google.com' && !url.username && !url.password &&
      url.pathname.startsWith('/mail/') && url.hash ? url.href : null;
  } catch { return null; }
}
function emptyResult(from: string, through: string, unavailable = false): AssetDailyReports {
  return { state: unavailable ? 'unavailable' : 'empty', from, through, total: unavailable ? null : 0,
    latestDate: null, latestConflict: false, rows: [] };
}
export function projectAssetDailyReports(
  organizationId: string, assetId: string, from: string, through: string,
  sources: ReportSource[], rows: ReportRow[],
): AssetDailyReports {
  // A source in review is evidence, not a canonical equipment state.
  const eligible = sources.filter(s => s.organization_id === organizationId &&
    s.reported_date >= from && s.reported_date <= through &&
    (s.status === 'review_required' || (s.status === 'official_source' && s.is_current)));
  const byId = new Map(eligible.map(s => [s.id,s]));
  if (byId.size !== eligible.length) return emptyResult(from,through,true);
  const versionCounts = new Map<string,number>();
  for (const s of eligible) {
    const key = s.mine + '|' + s.reported_date;
    versionCounts.set(key,(versionCounts.get(key) ?? 0) + 1);
  }
  const scoped = rows.filter(r => r.organization_id === organizationId && r.canonical_asset_id === assetId &&
    r.evidence_role === 'reported' && r.reconciliation_status === 'matched' &&
    r.validation_status !== 'rejected' && byId.get(r.source_id)?.source_manifest_id);
  if (new Set(scoped.map(r => r.id)).size !== scoped.length) return emptyResult(from,through,true);
  const byDate = new Map<string,number>();
  for (const r of scoped) {
    const d = byId.get(r.source_id)!.reported_date;
    byDate.set(d,(byDate.get(d) ?? 0) + 1);
  }
  const result: AssetDailyReport[] = scoped.map(r => {
    const s = byId.get(r.source_id)!;
    const conflict = (byDate.get(s.reported_date) ?? 0) > 1 ||
      (versionCounts.get(s.mine + '|' + s.reported_date) ?? 0) > 1;
    const review = conflict ? 'conflict' : s.status === 'official_source' && s.is_current && r.validation_status === 'valid'
      ? 'validated_report' : 'review_required';
    return { id:r.id,date:s.reported_date,mine:s.mine,file:s.source_file,sheet:r.source_sheet,row:r.source_row,
      messageUrl:sourceUrl(s.source_url),reportedStatus:r.raw_status,meterValue:r.meter_value,meterUnit:r.meter_unit,
      detail:r.detail,workPerformed:r.work_performed,partRequired:r.part_required,review };
  }).sort((a,b) => b.date.localeCompare(a.date) || a.mine.localeCompare(b.mine) || a.id.localeCompare(b.id));
  if (!result.length) return emptyResult(from,through);
  return { state:'available',from,through,total:result.length,latestDate:result[0].date,
    latestConflict:result[0].review === 'conflict', rows:result.slice(0,HISTORY_LIMIT) };
}

export async function loadAssetDailyReports(context: OrganizationSuccessContext, assetId: string): Promise<AssetDailyReports> {
  const {supabase,organizationId}=context;
  const through = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const start = new Date(through+'T00:00:00Z');
  start.setUTCDate(start.getUTCDate()-WINDOW_DAYS+1);
  const from = start.toISOString().slice(0,10);
  try {
    const signal=AbortSignal.timeout(3000);
    // Read all source versions in the window, including review versions,
    // to detect conflicting reports even when only one version links the asset.
    const sourceResult=await supabase.from('maintenance_reported_availability_sources')
      .select('id,organization_id,mine,reported_date,source_manifest_id,source_file,source_url,status,is_current',{count:'exact'})
      .eq('organization_id',organizationId).gte('reported_date',from).lte('reported_date',through)
      .or('status.eq.review_required,and(status.eq.official_source,is_current.eq.true)')
      .order('reported_date',{ascending:false}).order('id').limit(SOURCE_LIMIT).abortSignal(signal);
    if(sourceResult.error || sourceResult.count!==sourceResult.data?.length)return emptyResult(from,through,true);
    const sources=(sourceResult.data ?? []) as ReportSource[];
    if(!sources.length)return emptyResult(from,through);
    const results=await Promise.all(Array.from({length:Math.ceil(sources.length/50)},(_,index)=>
      supabase.from('maintenance_reported_availability_rows')
        .select('id,organization_id,source_id,canonical_asset_id,evidence_role,reconciliation_status,validation_status,raw_status,meter_unit,meter_value,detail,work_performed,part_required,source_sheet,source_row',{count:'exact'})
        .eq('organization_id',organizationId).eq('canonical_asset_id',assetId)
        .eq('evidence_role','reported').eq('reconciliation_status','matched').neq('validation_status','rejected')
        .in('source_id',sources.slice(index*50,index*50+50).map(s=>s.id))
        .order('id').limit(ROW_LIMIT).abortSignal(signal)
    ));
    if(results.some(r=>r.error || r.count!==r.data?.length))return emptyResult(from,through,true);
    const rows=results.flatMap(r=>(r.data ?? []) as ReportRow[]);
    return projectAssetDailyReports(organizationId,assetId,from,through,sources,rows);
  } catch { return emptyResult(from,through,true); }
}
