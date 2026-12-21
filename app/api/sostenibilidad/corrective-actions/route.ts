export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { getSustainabilityContext, normalizeCorrectiveActionStatus, SupabaseServerClient } from '@/lib/api/sostenibilidad-mvp';

import { effectiveActionDay, validActionDay } from '@/lib/hse/corrective-action-summary.mjs';

function parseActualCompletionDate(value: unknown) {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
  const day = typeof value === 'string' ? validActionDay(value.trim()) : null;
  return day !== null && day <= effectiveActionDay() ? day : false;
}

const invalidClosureDate = 'La fecha real de cierre debe ser válida, no futura y tener formato AAAA-MM-DD.';

async function getOrganizationNcIds(supabase: SupabaseServerClient, organizationId: string) {
  const { data, error } = await supabase.from('sostenibilidad_nonconformances').select('id').eq('organization_id', organizationId);
  if (error) throw error;
  return (data || []).map((row) => row.id);
}

async function validateNcBelongsToOrganization(supabase: SupabaseServerClient, ncId: string, organizationId: string) {
  const { data, error } = await supabase.from('sostenibilidad_nonconformances').select('id').eq('id', ncId).eq('organization_id', organizationId).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function resolveNcId(supabase: SupabaseServerClient, organizationId: string, ncId?: string | null, ncNumber?: string | null) {
  const normalizedNcId = normalizeText(ncId);
  if (normalizedNcId) return await validateNcBelongsToOrganization(supabase, normalizedNcId, organizationId) ? normalizedNcId : '';
  const normalizedNcNumber = normalizeText(ncNumber);
  if (!normalizedNcNumber) return '';
  const { data, error } = await supabase.from('sostenibilidad_nonconformances').select('id').eq('organization_id', organizationId).eq('nc_number', normalizedNcNumber).maybeSingle();
  if (error) throw error;
  return data?.id || '';
}

function normalizeText(value: unknown) { return String(value ?? '').trim().replace(/\s+/g, ' '); }
function normalizeDate(value: unknown) { const text = normalizeText(value); return text || null; }
function normalizeStatus(value: unknown) {
  const text = normalizeText(value).toLowerCase();
  if (['planned', 'planificada', 'planificado', 'pending', 'pendiente'].includes(text)) return 'planned';
  if (['in_progress', 'en progreso', 'en_progreso', 'progress'].includes(text)) return 'in_progress';
  if (['completed', 'completada', 'completado', 'done', 'cerrada', 'cerrado'].includes(text)) return 'completed';
  if (['cancelled', 'cancelada', 'cancelado'].includes(text)) return 'cancelled';
  return 'planned';
}
function normalizeMoney(value: unknown) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; }

export async function GET(request: NextRequest) {
  const context = await getSustainabilityContext(request);
  if (!context.ok) return context.response;
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const ncId = request.nextUrl.searchParams.get('ncId') || request.nextUrl.searchParams.get('nc_id') || request.nextUrl.searchParams.get('nonconformanceId');
    let ncIds: string[];
    if (ncId) {
      if (!await validateNcBelongsToOrganization(context.supabase, ncId, context.organizationId))
        return NextResponse.json({ error: 'No conformidad no disponible.' }, { status: 404, headers });
      ncIds = [ncId];
    } else {
      const { data, error, count } = await context.supabase.from('sostenibilidad_nonconformances')
        .select('id', { count: 'exact' }).eq('organization_id', context.organizationId);
      if (error || !Array.isArray(data) || count !== data.length) throw new Error('Incomplete parent nonconformance list');
      ncIds = data.map((row) => row.id);
    }
    if (ncIds.length === 0) return NextResponse.json({ data: [], corrective_actions: [], total: 0, complete: true }, { headers });
    const { data, error, count } = await context.supabase.from('sostenibilidad_corrective_actions')
      .select('*', { count: 'exact' }).in('nc_id', ncIds).order('scheduled_completion_date', { ascending: true });
    if (error || !Array.isArray(data) || count === null || count < data.length) throw new Error('Unverified corrective action list');
    const rows = data.map((row) => ({ ...row, status: normalizeCorrectiveActionStatus(row.status) }));
    return NextResponse.json({ data: rows, corrective_actions: rows, total: count, complete: count === rows.length }, { headers });
  } catch (error) {
    console.error('[sostenibilidad][corrective-actions] GET:', error instanceof Error ? error.message : 'source_unavailable');
    return NextResponse.json({ error: 'No se pudo verificar la lista de acciones correctivas.' }, { status: 503, headers });
  }
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.HSE_RIESGOS, true);
  if (!access.authorized) return access.response;
  const context = await getSustainabilityContext(request);
  if (!context.ok) return context.response;
  try {
    const body = await request.json();
    const actualCompletionDate = parseActualCompletionDate(body.actual_completion_date);
    if (actualCompletionDate === false) return NextResponse.json({ error: invalidClosureDate }, { status: 400 });
    const ncId = await resolveNcId(context.supabase, context.organizationId, body.ncId || body.nc_id, body.ncNumber || body.nc_number);
    if (!ncId) return NextResponse.json({ error: 'ncId or ncNumber is required' }, { status: 400 });
    if (!await validateNcBelongsToOrganization(context.supabase, ncId, context.organizationId)) return NextResponse.json({ error: 'Nonconformance not found' }, { status: 404 });
    const { data: existingForNc } = await context.supabase.from('sostenibilidad_corrective_actions').select('id').eq('nc_id', ncId);
    const caNumber = `CA-${new Date().getFullYear()}-${String(((existingForNc || []).length || 0) + 1).padStart(4, '0')}`;
    const { data, error } = await context.supabase.from('sostenibilidad_corrective_actions').insert({ nc_id: ncId, ca_number: caNumber, action_description: normalizeText(body.actionDescription || body.action_description), responsible_person: context.userId, responsible_person_name: normalizeText(body.responsiblePerson || context.userName || context.userEmail), scheduled_completion_date: normalizeDate(body.scheduledCompletionDate || body.scheduled_completion_date), status: normalizeStatus(body.status || 'planned'), actual_completion_date: actualCompletionDate, verification_method: normalizeText(body.verificationMethod || body.verification_method || 'inspection'), estimated_cost: normalizeMoney(body.estimatedCost || body.estimated_cost || 0), updated_at: new Date().toISOString() }).select('*').single();
    if (error) throw error;
    return NextResponse.json({ data, id: data.id }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo crear la acción correctiva';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.HSE_RIESGOS, true);
  if (!access.authorized) return access.response;
  const context = await getSustainabilityContext(request);
  if (!context.ok) return context.response;
  try {
    const body = await request.json();
    const actualCompletionDate = parseActualCompletionDate(body.actual_completion_date);
    if (actualCompletionDate === false) return NextResponse.json({ error: invalidClosureDate }, { status: 400 });
    const ncId = await resolveNcId(context.supabase, context.organizationId, body.ncId || body.nc_id, body.ncNumber || body.nc_number);
    if (!body.id) return NextResponse.json({ error: 'id is required' }, { status: 400 });
    const scopedNcIds = ncId ? [ncId] : await getOrganizationNcIds(context.supabase, context.organizationId);
    let datePatch = actualCompletionDate;
    let statusPatch = body.status ? normalizeStatus(body.status) : undefined;
    let snapshot: { status: string | null; actual_completion_date: string | null } | null = null;
    if (datePatch !== undefined || statusPatch !== undefined) {
      const { data: current, error: lookupError } = await context.supabase.from('sostenibilidad_corrective_actions')
        .select('status, actual_completion_date').eq('id', body.id).in('nc_id', scopedNcIds).maybeSingle();
      if (lookupError) throw lookupError;
      if (!current) return NextResponse.json({ error: 'Acción correctiva no disponible.' }, { status: 404 });
      snapshot = current;
      const requestedStatus = normalizeCorrectiveActionStatus(body.status);
      const previouslyVerified = normalizeCorrectiveActionStatus(current.status) === 'verified';
      if (previouslyVerified) {
        if ((statusPatch !== undefined && requestedStatus !== 'verified') ||
            (datePatch !== undefined && datePatch !== current.actual_completion_date)) {
          return NextResponse.json({ error: 'La acción ya está verificada. La corrección de su estado o fecha requiere revisión.' }, { status: 409 });
        }
        datePatch = undefined;
        statusPatch = undefined;
      } else if (statusPatch !== undefined && requestedStatus === 'verified') {
        return NextResponse.json({ error: 'La verificación requiere su propio flujo de revisión.' }, { status: 400 });
      }
    }
    let update = context.supabase.from('sostenibilidad_corrective_actions').update({ action_description: body.action_description || body.actionDescription ? normalizeText(body.action_description || body.actionDescription) : undefined, responsible_person_name: body.responsible_person_name || body.responsiblePerson ? normalizeText(body.responsible_person_name || body.responsiblePerson) : undefined, scheduled_completion_date: body.scheduled_completion_date !== undefined || body.scheduledCompletionDate !== undefined ? normalizeDate(body.scheduled_completion_date || body.scheduledCompletionDate) : undefined, actual_completion_date: datePatch, status: statusPatch, verification_method: body.verification_method !== undefined || body.verificationMethod !== undefined ? normalizeText(body.verification_method || body.verificationMethod) || null : undefined, estimated_cost: body.estimated_cost !== undefined ? normalizeMoney(body.estimated_cost) : body.estimatedCost !== undefined ? normalizeMoney(body.estimatedCost) : undefined, actual_cost: body.actual_cost !== undefined ? normalizeMoney(body.actual_cost) : undefined, updated_at: new Date().toISOString() }).eq('id', body.id).in('nc_id', scopedNcIds);
    if (snapshot) {
      update = snapshot.status === null ? update.is('status', null) : update.eq('status', snapshot.status);
      update = snapshot.actual_completion_date === null
        ? update.is('actual_completion_date', null) : update.eq('actual_completion_date', snapshot.actual_completion_date);
    }
    const { data, error } = await update.select('*').maybeSingle();
    if (!error && !data) return NextResponse.json({ error: 'La acción cambió o ya no está disponible. Recarga la lista y revisa antes de guardar.' }, { status: 409 });
    if (error) throw error;
    return NextResponse.json({ data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar la acción correctiva';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
