import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getUserModuleAccess, MODULE_KEYS } from '@/lib/api/module-access';
import { readGanttLiveEvidence } from '@/lib/gerencia/gantt-live-evidence';

export const dynamic = 'force-dynamic';

const REVIEWABLE_UNIT_KEYS = ['minas'] as const;
const managementReadRoles = new Set(['superadmin', 'admin', 'manager']);

function canReview(accessLevel: string | undefined) {
  return accessLevel === 'ED';
}

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const moduleAccess = await getUserModuleAccess(context.userId);
  const reviewer = canReview(moduleAccess.access[MODULE_KEYS.GERENCIA_GANTT_ACCEPTANCE]);
  if (!reviewer && !managementReadRoles.has(String(context.role || '').toLowerCase())) {
    return NextResponse.json({ error: 'No tienes acceso al avance del Gantt.' }, { status: 403 });
  }

  const { data, error } = await context.supabase
    .from('gantt_acceptance_reviews')
    .select('id,unit_key,decision,reviewer_profile_id,reviewer_name,comment,evidence_reference,created_at')
    .eq('organization_id', context.organizationId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) return NextResponse.json({ error: 'No se pudo leer el historial de aceptación Gantt.' }, { status: 503 });

  return NextResponse.json({
    reviews: data || [],
    operationalEvidence: await readGanttLiveEvidence(context, moduleAccess.access),
    canReview: reviewer,
    reviewableUnitKeys: reviewer ? REVIEWABLE_UNIT_KEYS : [],
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  const moduleAccess = await getUserModuleAccess(context.userId);
  if (!canReview(moduleAccess.access[MODULE_KEYS.GERENCIA_GANTT_ACCEPTANCE])) {
    return NextResponse.json({ error: 'Se requiere el permiso específico de revisor Gantt.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const unitKey = String(body?.unitKey || '');
  const decision = String(body?.decision || '');
  const comment = String(body?.comment || '').trim();
  const evidenceReference = body?.evidenceReference == null ? null : String(body.evidenceReference).trim();
  if (!REVIEWABLE_UNIT_KEYS.includes(unitKey as (typeof REVIEWABLE_UNIT_KEYS)[number])) {
    return NextResponse.json({ error: 'Este cargo sólo puede revisar la unidad Minas.' }, { status: 403 });
  }
  if (!['accepted', 'changes_requested'].includes(decision)) {
    return NextResponse.json({ error: 'Selecciona aceptar o solicitar correcciones.' }, { status: 400 });
  }
  if (comment.length < 10 || comment.length > 4000) {
    return NextResponse.json({ error: 'Agrega un comentario de revisión de 10 a 4.000 caracteres.' }, { status: 422 });
  }
  if (evidenceReference && evidenceReference.length > 1000) {
    return NextResponse.json({ error: 'La referencia de evidencia no puede superar 1.000 caracteres.' }, { status: 422 });
  }

  const { data, error } = await context.supabase
    .from('gantt_acceptance_reviews')
    .insert({
      organization_id: context.organizationId,
      unit_key: unitKey,
      decision,
      reviewer_profile_id: context.userId,
      reviewer_name: context.userName || context.userEmail || context.userId,
      comment,
      evidence_reference: evidenceReference || null,
    })
    .select('id,unit_key,decision,reviewer_profile_id,reviewer_name,comment,evidence_reference,created_at')
    .single();
  if (error) return NextResponse.json({ error: 'No se pudo guardar la aceptación Gantt.' }, { status: 503 });

  return NextResponse.json({ review: data }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
}
