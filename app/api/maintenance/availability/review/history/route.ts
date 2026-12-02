import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getOrganizationContext } from '@/lib/api/organization-context';
import type { IdentityMatchField, ReviewEvidence } from '@/lib/maintenance/reported-availability-review.mjs';

export const dynamic = 'force-dynamic';

const pageSize = 50;
const headers = { 'Cache-Control': 'private, no-store' };

type DecisionRecord = {
  id: string; row_id: string; source_id: string; actor_id: string;
  reason: string; matched_fields: IdentityMatchField[]; decided_at: string;
};
type ReportRow = { id: string; raw_asset_name: string; source_sheet: string | null; source_row: number | null };
type ReportSource = {
  id: string; mine: string; reported_date: string;
  source_file: string | null; source_sheet: string | null; source_url: string | null;
};

function originalMessageUrl(value: string | null) {
  try {
    const url = new URL(value ?? '');
    if (url.origin === 'https://mail.google.com' && !url.username && !url.password
      && url.pathname.startsWith('/mail/') && url.hash) return url.href;
  } catch { /* Historical source may not have an original message URL. */ }
  return null;
}

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (access.organizationId !== context.organizationId || access.user?.id !== context.userId) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
  }

  const requestedPage = request.nextUrl.searchParams.get('pagina') ?? '0';
  if (!/^(0|[1-9]\d{0,2})$/.test(requestedPage)) {
    return NextResponse.json({ error: 'Página inválida.' }, { status: 400 });
  }
  const page = Number(requestedPage);
  if (process.env.MOTIL_AVAILABILITY_RECONCILIATION_ENABLED !== 'true') {
    return NextResponse.json({ enabled: false, items: [], total: 0, page, pageSize }, { headers });
  }

  try {
    // Read directly from the immutable decision ledger. Current exception status and the 30-day
    // review window do not determine whether a receipt appears in this history.
    const decisions = await context.supabase
      .from('maintenance_availability_identity_decisions')
      .select('id,row_id,source_id,actor_id,reason,matched_fields,decided_at', { count: 'exact' })
      .eq('organization_id', context.organizationId)
      .order('decided_at', { ascending: false })
      .order('id', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize - 1)
      .overrideTypes<DecisionRecord[], { merge: false }>();
    if (decisions.error || decisions.count === null || !decisions.data) throw new Error('Decisions unavailable');
    const records = decisions.data;
    if (!records.length) {
      return NextResponse.json({ enabled: true, items: [], total: decisions.count, page, pageSize }, { headers });
    }

    const rowIds = [...new Set(records.map(item => item.row_id))];
    const sourceIds = [...new Set(records.map(item => item.source_id))];
    const actorIds = [...new Set(records.map(item => item.actor_id))];
    const [rows, sources, profiles] = await Promise.all([
      context.supabase.from('maintenance_reported_availability_rows')
        .select('id,raw_asset_name,source_sheet,source_row')
        .eq('organization_id', context.organizationId).in('id', rowIds)
        .overrideTypes<ReportRow[], { merge: false }>(),
      context.supabase.from('maintenance_reported_availability_sources')
        .select('id,mine,reported_date,source_file,source_sheet,source_url')
        .eq('organization_id', context.organizationId).in('id', sourceIds)
        .overrideTypes<ReportSource[], { merge: false }>(),
      context.supabase.from('profiles').select('id,full_name,first_name,last_name').in('id', actorIds),
    ]);
    if (rows.error || sources.error || rows.data?.length !== rowIds.length
      || sources.data?.length !== sourceIds.length) throw new Error('Receipt source unavailable');
    const rowById = new Map((rows.data ?? []).map(row => [row.id, row]));
    const sourceById = new Map((sources.data ?? []).map(source => [source.id, source]));
    const names = new Map<string, string>();
    if (!profiles.error) {
      for (const profile of profiles.data ?? []) {
        names.set(profile.id, profile.full_name?.trim()
          || [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() || profile.id);
      }
    }
    const items = records.map(record => {
      const row = rowById.get(record.row_id)!;
      const source = sourceById.get(record.source_id)!;
      const evidence: ReviewEvidence[] = source.source_file ? [{
        file: source.source_file,
        sheet: row.source_sheet ?? source.source_sheet,
        row: row.source_row,
        messageUrl: originalMessageUrl(source.source_url),
      }] : [];
      return {
        receipt: {
          id: record.id,
          actorId: record.actor_id,
          actorName: names.get(record.actor_id) ?? record.actor_id,
          reason: record.reason,
          matchedFields: record.matched_fields,
          decidedAt: record.decided_at,
        },
        mine: source.mine,
        sourceDate: source.reported_date,
        assetName: row.raw_asset_name || 'Equipo sin nombre',
        evidence,
      };
    });
    return NextResponse.json({ enabled: true, items, total: decisions.count, page, pageSize }, { headers });
  } catch {
    return NextResponse.json({ error: 'No fue posible consultar el historial.' }, { status: 503, headers });
  }
}
