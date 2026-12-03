export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const isCalendarDate = (value: string) => {
  if (!datePattern.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const requestedDate = request.nextUrl.searchParams.get('date');
  if (requestedDate && !isCalendarDate(requestedDate)) {
    return NextResponse.json({ error: 'La fecha debe tener formato AAAA-MM-DD.' }, { status: 400 });
  }

  const [stockDocResult, mineResult] = await Promise.all([
    context.supabase.from('production_source_documents')
      .select('id,source_file,source_file_sha256,period_start,period_end,canonical_role,source_kind')
      .eq('organization_id', context.organizationId).eq('canonical_role', 'canonical')
      .ilike('source_file', 'Nueva stock %.xlsx').order('period_end', { ascending: false }).limit(1),
    context.supabase.from('production_mine_sources')
      .select('id,name,normalized_name').eq('organization_id', context.organizationId)
      .ilike('name', '%Peumo%').limit(5),
  ]);
  if (stockDocResult.error || mineResult.error) {
    return NextResponse.json({ error: 'No fue posible consultar las fuentes de Producción.' }, { status: 503 });
  }

  const stockDocument = stockDocResult.data?.[0] ?? null;
  const peumo = (mineResult.data ?? []).find((mine) =>
    String(mine.normalized_name || mine.name).toLocaleLowerCase('es-CL').replace(/^mina\s+/, '').trim() === 'peumo') ?? null;

  const normalizedResult = stockDocument
    ? await context.supabase.from('production_source_normalized_records')
      .select('record_type,source_sheet,source_row,normalized_values')
      .eq('organization_id', context.organizationId).eq('source_file_sha256', stockDocument.source_file_sha256)
      .eq('semantic_status', 'source_reported').eq('record_type', 'stock_week_extraction_peumo').limit(2)
    : { data: [], error: null };
  if (normalizedResult.error) {
    return NextResponse.json({ error: 'No fue posible leer la extracción diaria reportada.' }, { status: 503 });
  }

  const dailyRecord = (normalizedResult.data ?? [])[0] ?? null;
  const dailyValues = asRecord(dailyRecord?.normalized_values);
  const dailyMap = asRecord(dailyValues.daily_actual_through_cutoff ?? dailyValues.daily_actual);
  const availableDates = Object.keys(dailyMap).filter((date) =>
    isCalendarDate(date)
    && asNumber(dailyMap[date]) !== null
    && (!stockDocument?.period_start || date >= stockDocument.period_start)
    && (!stockDocument?.period_end || date <= stockDocument.period_end),
  ).sort();
  const date = requestedDate ?? availableDates.at(-1) ?? null;
  const actualTons = date ? asNumber(dailyMap[date]) : null;

  const plansResult = date ? await context.supabase.from('production_monthly_plans')
    .select('id,plan_code,period_start,period_end,status,source_document_id,approved_by,transport_days,total_mineral_to_plant_tons')
    .eq('organization_id', context.organizationId).in('status', ['approved', 'active'])
    .lte('period_start', date).gte('period_end', date).order('period_start', { ascending: false }).limit(5)
    : { data: [], error: null };
  if (plansResult.error) {
    return NextResponse.json({ error: 'No fue posible consultar el programa aprobado de la mina.' }, { status: 503 });
  }
  const activePlan = (plansResult.data ?? [])[0] ?? null;
  const [planLinesResult, planDocumentResult] = activePlan ? await Promise.all([
    context.supabase.from('production_monthly_plan_lines')
      .select('mine_source_id,mine_name_raw,planned_tons,source_reference,line_type,priority')
      .eq('organization_id', context.organizationId).eq('plan_id', activePlan.id)
      .eq('line_type', 'mine_total').order('priority', { ascending: true }),
    activePlan.source_document_id
      ? context.supabase.from('production_source_documents')
        .select('source_file,source_file_sha256,period_start,period_end,canonical_role')
        .eq('organization_id', context.organizationId).eq('id', activePlan.source_document_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]) : [{ data: [], error: null }, { data: null, error: null }];
  if (planLinesResult.error || planDocumentResult.error) {
    return NextResponse.json({ error: 'No fue posible verificar el respaldo del programa.' }, { status: 503 });
  }

  const planLine = (planLinesResult.data ?? []).find((line) =>
    (peumo && line.mine_source_id === peumo.id)
    || String(line.mine_name_raw ?? '').toLocaleLowerCase('es-CL').replace(/^mina\s+/, '').trim() === 'peumo') ?? null;

  return NextResponse.json({
    mine: 'Peumo',
    selectedDate: date,
    availableDates,
    extraction: {
      dailyTons: actualTons,
      status: actualTons === null ? 'missing' : 'source_reported',
      source: stockDocument ? {
        file: stockDocument.source_file,
        sha256: stockDocument.source_file_sha256,
        sheet: dailyRecord?.source_sheet ?? null,
        row: dailyRecord?.source_row ?? null,
        cutoff: stockDocument.period_end,
      } : null,
    },
    program: activePlan ? {
      code: activePlan.plan_code,
      status: activePlan.status,
      approvedBy: activePlan.approved_by,
      periodStart: activePlan.period_start,
      periodEnd: activePlan.period_end,
      dailyTons: null,
      monthlyMineTons: asNumber(planLine?.planned_tons),
      sourceReference: planLine?.source_reference ?? null,
      source: planDocumentResult.data ? {
        file: planDocumentResult.data.source_file,
        sha256: planDocumentResult.data.source_file_sha256,
        periodStart: planDocumentResult.data.period_start,
        periodEnd: planDocumentResult.data.period_end,
      } : null,
      dailyScheduleAvailable: false,
    } : null,
    reconciliation: actualTons !== null && planLine && asNumber(planLine.planned_tons) !== null
      ? 'daily_schedule_missing'
      : 'pending_evidence',
    note: 'El archivo de stock reporta extracción por día. El programa disponible está definido por mes; no se distribuye a días ni se declara conciliado sin una pauta diaria aprobada.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

