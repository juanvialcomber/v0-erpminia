export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { isCalendarDate, reconcileStockDay, STOCK_RECORD_TYPES } from '@/lib/production/stock-reconciliation.mjs';

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const mineKey = (value: unknown) => String(value ?? '').toLocaleLowerCase('es-CL').replace(/^mina\s+/, '').trim();

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.PROD_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const requestedDate = request.nextUrl.searchParams.get('date');
  if (requestedDate !== null && !isCalendarDate(requestedDate)) {
    return NextResponse.json({ error: 'La fecha debe tener formato AAAA-MM-DD.' }, { status: 400 });
  }
  const [stockDocResult, mineResult] = await Promise.all([
    context.supabase.from('production_source_documents')
      .select('id,source_file,source_file_sha256,period_start,period_end')
      .eq('organization_id', context.organizationId).eq('canonical_role', 'canonical').eq('source_kind', 'actual')
      .ilike('source_file', 'Nueva stock %.xlsx').not('period_end','is',null)
      .order('period_end', { ascending: false }).order('created_at', { ascending: false }).limit(1),
    context.supabase.from('production_mine_sources')
      .select('id,name,normalized_name').eq('organization_id', context.organizationId)
      .in('normalized_name', ['mina peumo','peumo','mina don jaime','don jaime']),
  ]);
  if (stockDocResult.error || mineResult.error) {
    return NextResponse.json({ error: 'No fue posible consultar las fuentes de Producción.' }, { status: 503 });
  }
  const stockDocument = stockDocResult.data?.[0] ?? null;
  const normalizedResult = stockDocument
    ? await context.supabase.from('production_source_normalized_records')
      .select('record_type,source_sheet,source_row,normalized_values')
      .eq('organization_id', context.organizationId).eq('source_file_sha256', stockDocument.source_file_sha256)
      .eq('semantic_status', 'source_reported').in('record_type', STOCK_RECORD_TYPES).limit(100)
    : { data: [], error: null };
  if (normalizedResult.error || (normalizedResult.data?.length ?? 0) >= 100) {
    return NextResponse.json({ error: 'No fue posible verificar las filas del cierre diario.' }, { status: 503 });
  }
  const daily = reconcileStockDay(normalizedResult.data ?? [], stockDocument, requestedDate);
  const date = daily.date;
  const planDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const plansResult = await context.supabase.from('production_monthly_plans')
    .select('id,plan_code,period_start,period_end,status,source_document_id,approved_by')
    .eq('organization_id', context.organizationId).in('status', ['approved', 'active'])
    .lte('period_start', planDate).gte('period_end', planDate).limit(2);
  if (plansResult.error) {
    return NextResponse.json({ error: 'No fue posible consultar el programa aprobado de las minas.' }, { status: 503 });
  }
  // Overlapping approved plans are ambiguous; never silently pick a version.
  const activePlan = plansResult.data?.length === 1 ? plansResult.data[0] : null;
  const [planLinesResult, planDocumentResult, historicalResult] = await Promise.all([
    activePlan ? context.supabase.from('production_monthly_plan_lines')
      .select('mine_source_id,mine_name_raw,planned_tons,source_reference')
      .eq('organization_id', context.organizationId).eq('plan_id', activePlan.id)
      .eq('line_type', 'mine_total').limit(100) : Promise.resolve({ data: [], error: null }),
    activePlan?.source_document_id ? context.supabase.from('production_source_documents')
      .select('source_file,source_file_sha256,period_start,period_end,canonical_role')
      .eq('organization_id', context.organizationId).eq('id', activePlan.source_document_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    date ? context.supabase.from('production_mineral_stock_daily')
      .select('stock_date,opening_tons,receipts_tons,consumption_tons,closing_tons,reported_closing_tons,balance_delta_tons,data_status,source_file_sha256,source_sheet,source_row')
      .eq('organization_id', context.organizationId).eq('mine_scope', 'PLANTA').eq('stock_date', date).limit(2)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (planLinesResult.error || planDocumentResult.error || historicalResult.error || (planLinesResult.data?.length ?? 0) >= 100) {
    return NextResponse.json({ error: 'No fue posible verificar los respaldos del cierre y programa.' }, { status: 503 });
  }
  const mines = daily.mines.map(mine => {
    const identities = (mineResult.data ?? []).filter(row => mineKey(row.normalized_name || row.name) === mineKey(mine.name));
    const identity = identities.length === 1 ? identities[0] : null;
    const lines = (planLinesResult.data ?? []).filter(line => line.mine_source_id
      ? Boolean(identity && line.mine_source_id === identity.id)
      : mineKey(line.mine_name_raw) === mineKey(mine.name));
    const planLine = lines.length === 1 ? lines[0] : null;
    return {
      key: mine.key, name: mine.name,
      extraction: { dailyTons: mine.dailyTons, status: mine.dailyTons === null ? 'missing' : 'source_reported', source: mine.source },
      program: activePlan && planLine ? {
        code: activePlan.plan_code, status: activePlan.status, approvedBy: activePlan.approved_by,
        periodStart: activePlan.period_start, periodEnd: activePlan.period_end,
        dailyTons: null, monthlyMineTons: asNumber(planLine.planned_tons),
        sourceReference: planLine.source_reference ?? null,
        source: planDocumentResult.data ? {
          file: planDocumentResult.data.source_file, sha256: planDocumentResult.data.source_file_sha256,
          periodStart: planDocumentResult.data.period_start, periodEnd: planDocumentResult.data.period_end,
        } : null, dailyScheduleAvailable: false,
      } : null,
    };
  });
  const peumo = mines[0];
  return NextResponse.json({
    mine: peumo.name, selectedDate: date, availableDates: daily.dates,
    extraction: peumo.extraction, program: peumo.program,
    reconciliation: peumo.extraction.dailyTons !== null && peumo.program?.monthlyMineTons !== null && peumo.program && date && date >= peumo.program.periodStart && date <= peumo.program.periodEnd
      ? 'daily_schedule_missing' : 'pending_evidence',
    mines, balance: daily.balance, planDate,
    historicalPlantBalance: historicalResult.data?.length === 1 ? historicalResult.data[0] : null,
    planConflict: (plansResult.data?.length ?? 0) > 1,
    note: 'El balance reproduce la planilla original; transporte reportado no acredita recepción independiente. Los cambios de saldo entre semanas quedan separados del consumo. El programa vigente corresponde al mes actual, no necesariamente al día histórico elegido.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
