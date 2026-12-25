export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getUserModuleAccess, isAdminRole, MODULE_KEYS } from '@/lib/api/module-access';
import { countDashboardStates, hasExplicitDashboardTestTag, MODULE_DASHBOARD_LIMIT, WORK_ORDER_DASHBOARD_STAGES } from '@/lib/dashboard/module-dashboard-counts.mjs';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { getMaintenanceWorkOrderCreationCapability } from '@/lib/maintenance/work-order-create-access';
import { resolveMaintenanceViewerMode } from '@/lib/maintenance/viewer-mode';
import { resolveWorkshopHeadScope, workshopHeadOrderFilter, workshopSiteFromKnownLocation, workshopSiteFromRoleTitle } from '@/lib/maintenance/workshop-site-scope';
import { workOrderScopeViolation } from '@/lib/maintenance/work-order-scope.mjs';

type WorkOrderRow = {
  id: string;
  work_order_number: string;
  asset_id: string | null;
  canonical_asset_id: string | null;
  assigned_person_id: string | null;
  title: string | null;
  description: string | null;
  work_type: string | null;
  status: string | null;
  priority: string | null;
  assigned_to_name: string | null;
  cost_center_id: string | null;
  planned_duration_hours: number | string | null;
  actual_duration_hours: number | string | null;
  scheduled_date: string | null;
  completion_date: string | null;
  root_cause: string | null;
  preventive_actions: string | null;
  meter_reading: number | string | null;
  meter_unit: string | null;
  creation_request_id: string | null;
  created_by: string | null;
  created_at: string;
};

type CanonicalAssetRow = { id: string; asset_code: string; name: string; asset_type: string | null; is_active: boolean };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type SupervisorReviewRow = {
  work_order_id: string;
  status: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
};

type WorkOrderPayload = {
  canonicalAssetId?: string;
  generalWorkConfirmed?: boolean;
  canonical_asset_id?: string;
  reviewId?: string | null;
  review_id?: string | null;
  planningDecisionId?: string | null;
  assignedPersonId?: string | null;
  assigned_person_id?: string | null;
  title?: string;
  description?: string | null;
  requestedMaterials?: string | null;
  requested_materials?: string | null;
  materials?: Array<{
    canonicalProductId?: string;
    canonical_product_id?: string;
    quantityRequired?: number | string;
    quantity_required?: number | string;
  }>;
  workType?: string;
  work_type?: string;
  priority?: string;
  scheduledDate?: string | null;
  scheduled_date?: string | null;
  plannedDurationHours?: number | string;
  planned_duration_hours?: number | string;
  assignedToName?: string | null;
  assigned_to_name?: string | null;
  meterReading?: number | string | null;
  meter_reading?: number | string | null;
  meterUnit?: string | null;
  meter_unit?: string | null;
  costCenterId?: string | null;
  cost_center_id?: string | null;
  detectedAt?: string | null;
  detected_at?: string | null;
};

function isExplicitDemoRecord(row: Pick<WorkOrderRow,'title'|'description'>) {
  const value = `${row.title || ''} ${row.description || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return /(^|\s)(demo|uat)(\s|$)/.test(value);
}

function mapWorkOrder(row: WorkOrderRow, asset?: CanonicalAssetRow | null, review?: SupervisorReviewRow | null) {
  return {
    ...row,
    asset_id: row.canonical_asset_id,
    asset_name: asset?.name || null,
    asset_code: asset?.asset_code || null,
    asset_type: asset?.asset_type || null,
    record_scope: row.created_by ? 'operational' : 'historical',
    progress_percentage: row.status === 'completed' ? 100 : row.status === 'in_progress' ? 50 : 0,
    approval_status: row.status === 'completed' ? (review?.status || 'pending') : null,
    reviewed_by_name: review?.reviewed_by_name || null,
    reviewed_at: review?.reviewed_at || null,
  };
}

async function loadAssetMap(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, rows: WorkOrderRow[]) {
  const ids = [...new Set(rows.map((row) => row.canonical_asset_id).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map<string, CanonicalAssetRow>();
  const { data, error } = await context.supabase
    .from('maintenance_canonical_assets_v1')
    .select('id,asset_code,name,asset_type,is_active')
    .eq('organization_id', context.organizationId)
    .in('id', ids);
  if (error) throw error;
  return new Map(((data || []) as CanonicalAssetRow[]).map((asset) => [asset.id, asset]));
}

async function loadReviewMap(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }, rows: WorkOrderRow[]) {
  const ids = rows
    .filter((row) => row.status === 'completed')
    .map((row) => row.id);
  if (ids.length === 0) return new Map<string, SupervisorReviewRow>();

  const { data, error } = await context.supabase
    .from('work_order_supervisor_reviews')
    .select('work_order_id,status,reviewed_by_name,reviewed_at')
    .eq('organization_id', context.organizationId)
    .in('work_order_id', ids);
  if (error) throw error;

  return new Map(((data || []) as SupervisorReviewRow[]).map((review) => [review.work_order_id, review]));
}


async function recordEmergencyDetection(
  context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true },
  workOrder: WorkOrderRow,
  detectedAtIso: string | null,
) {
  if (!detectedAtIso) return;

  const { data: existing, error: existingError } = await context.supabase
    .from('work_order_events')
    .select('id')
    .eq('organization_id', context.organizationId)
    .eq('work_order_id', workOrder.id)
    .eq('event_type', 'emergency_detected')
    .limit(1)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) return;

  const { error } = await context.supabase.from('work_order_events').insert({
    organization_id: context.organizationId,
    work_order_id: workOrder.id,
    canonical_asset_id: workOrder.canonical_asset_id,
    event_type: 'emergency_detected',
    event_at: detectedAtIso,
    actor_id: context.authUserId,
    source_table: 'maintenance_work_orders',
    source_record_id: workOrder.id,
    summary: 'Hora de detección de emergencia informada por operador',
    payload: {
      detected_at: detectedAtIso,
      recorded_at: new Date().toISOString(),
      semantics: 'operator-reported emergency detection time; not inferred from OT creation',
    },
  });
  if (error) throw error;
}

async function recordCreationScopeContext(
  context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true },
  request: NextRequest,
  workOrder: WorkOrderRow,
  generalWorkConfirmed: boolean,
) {
  const { error } = await context.supabase.from('audit_log').insert({
    organization_id: context.organizationId,
    user_id: context.authUserId,
    action: 'maintenance_ot_create_context',
    resource_type: 'maintenance_work_order',
    resource_identifier: workOrder.id,
    new_values: {
      canonical_asset_id: workOrder.canonical_asset_id,
      work_type: workOrder.work_type,
      general_work_confirmed: generalWorkConfirmed,
      creation_request_id: workOrder.creation_request_id,
    },
    user_agent: request.headers.get('user-agent'),
    status: 'completed',
  });
  if (error) console.error('[maintenance/work-orders:create-context]', error);
}

async function recordAdminInteractionTiming(
  context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true },
  request: NextRequest,
  workOrderId: string,
) {
  const raw = request.headers.get('x-motil-admin-interaction-ms');
  if (!raw) return;
  const durationMs = Number(raw);
  if (!Number.isFinite(durationMs) || durationMs < 1000 || durationMs > 30 * 60 * 1000) return;

  const { error } = await context.supabase.from('audit_log').insert({
    organization_id: context.organizationId,
    user_id: context.authUserId,
    action: 'maintenance_ot_create_interaction',
    resource_type: 'maintenance_work_order',
    resource_identifier: workOrderId,
    new_values: {
      duration_ms: Math.round(durationMs),
      seconds: Math.round(durationMs / 1000),
      metric_version: 'maintenance-admin-assisted-v1',
      semantics: 'active user interaction from first input on OT creation form to successful creation; excludes mechanical execution and waiting',
    },
    user_agent: request.headers.get('user-agent'),
    status: 'completed',
  });
  if (error) console.error('[maintenance/work-orders:admin-interaction]', error);
}

async function resolveExecutionPersonId(context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true }) {
  const { data: profile, error: profileError } = await context.supabase
    .from('profiles')
    .select('cargo_id')
    .eq('id', context.userId)
    .eq('organization_id', context.organizationId)
    .maybeSingle();
  if (profileError) throw profileError;

  let cargoName: string | null = null;
  if (profile?.cargo_id) {
    const { data: cargo, error: cargoError } = await context.supabase
      .from('cargos')
      .select('name')
      .eq('id', profile.cargo_id)
      .maybeSingle();
    if (cargoError) throw cargoError;
    cargoName = cargo?.name || null;
  }

  if (resolveMaintenanceViewerMode(cargoName) !== 'execution') {
    return { execution: false, personId: null as string | null };
  }

  const { data: person, error: personError } = await context.supabase
    .from('people')
    .select('id')
    .eq('organization_id', context.organizationId)
    .eq('profile_id', context.userId)
    .maybeSingle();
  if (personError) throw personError;

  return { execution: true, personId: person?.id || null };
}

async function recordRequestedMaterials(
  context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true },
  workOrder: WorkOrderRow,
  requestedMaterials: string | null,
) {
  const note = requestedMaterials?.trim();
  if (!note) return;

  const { data: existingEvent, error: existingEventError } = await context.supabase
    .from('work_order_events')
    .select('id')
    .eq('organization_id', context.organizationId)
    .eq('work_order_id', workOrder.id)
    .eq('event_type', 'material_request_recorded')
    .eq('source_record_id', workOrder.id)
    .limit(1)
    .maybeSingle();
  if (existingEventError) throw existingEventError;
  if (existingEvent) return;

  const { error } = await context.supabase.from('work_order_events').insert({
    organization_id: context.organizationId,
    work_order_id: workOrder.id,
    canonical_asset_id: workOrder.canonical_asset_id,
    event_type: 'material_request_recorded',
    event_at: new Date().toISOString(),
    actor_id: context.authUserId,
    source_table: 'maintenance_work_orders',
    source_record_id: workOrder.id,
    summary: 'Pedido de materiales registrado sin bloqueo de stock durante puesta en marcha',
    payload: {
      requested_materials_note: note,
      stock_policy: 'informational_non_blocking',
      quantity_status: 'operator_provided_or_unspecified',
      sku_status: 'operator_provided_or_unspecified',
    },
  });
  if (error) throw error;
}


async function recordStructuredMaterials(
  context: Awaited<ReturnType<typeof getOrganizationContext>> & { ok: true },
  workOrderId: string,
  materials: WorkOrderPayload['materials'],
) {
  const rows = Array.isArray(materials) ? materials : [];
  if (rows.length === 0) return;

  const normalized = rows.map((item) => ({
    canonicalProductId: item.canonicalProductId || item.canonical_product_id || '',
    quantityRequired: Number(item.quantityRequired ?? item.quantity_required ?? 0),
    requiredDate: null,
    notes: null,
  }));

  if (normalized.some((item) => !item.canonicalProductId || !Number.isFinite(item.quantityRequired) || item.quantityRequired <= 0)) {
    throw new Error('Los insumos seleccionados tienen datos inválidos');
  }

  const { error } = await context.supabase.rpc('replace_work_order_material_requirements_v1', {
    p_organization_id: context.organizationId,
    p_work_order_id: workOrderId,
    p_materials: normalized,
  });
  if (error) throw error;
}

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  try {
    const executionScope = await resolveExecutionPersonId(context);
    const workshopScope = await resolveWorkshopHeadScope(context);
    const executionWithoutPerson = executionScope.execution && !(workshopScope.isWorkshopHead ? workshopScope.personId : executionScope.personId);
    if (request.nextUrl.searchParams.get('scope') === 'resumen-gerencia') {
      const headers = {'Cache-Control':'private, no-store'};
      if (!isAdminRole(context.role)) {
        const module = await getUserModuleAccess(context.userId);
        if (!module.hasCargo || ![MODULE_KEYS.MANT_OPERACIONES,MODULE_KEYS.MANT_GERENCIAL].some(key =>
          ['LEC','ED'].includes(module.access[key]))) {
          return NextResponse.json({error:'Sin acceso a Mantenimiento.'},{status:403,headers});
        }
      }
      if (executionWithoutPerson) return NextResponse.json({error:'Asignación no verificable.'},{status:403,headers});
      let dashboard = context.supabase.from('maintenance_work_orders').select('id,status,work_order_number,title,description',{count:'exact'})
        .eq('organization_id',context.organizationId).not('created_by','is',null).in('status',WORK_ORDER_DASHBOARD_STAGES);
      if (workshopScope.isWorkshopHead) dashboard = dashboard.or(workshopHeadOrderFilter(workshopScope));
      else if (executionScope.execution && executionScope.personId) dashboard = dashboard.eq('assigned_person_id',executionScope.personId);
      const result = await dashboard.order('id').limit(MODULE_DASHBOARD_LIMIT+1);
      const stages = countDashboardStates(result,WORK_ORDER_DASHBOARD_STAGES,row=>row.status,
        row=>isExplicitDemoRecord(row)||hasExplicitDashboardTestTag(row.work_order_number,row.title));
      if (!stages) return NextResponse.json({error:'No se verificó el corte de órdenes de trabajo.'},{status:503,headers});
      const visibility=workshopScope.isWorkshopHead?'workshop':executionScope.execution?'assigned':'organization';
      return NextResponse.json({source:'motil_work_orders',visibility,total:stages.total,
        stages:stages.counts,generatedAt:new Date().toISOString()},{headers});
    }

    if (executionWithoutPerson) {
      return NextResponse.json({ workOrders: [], canonical: true, assignedOnly: true });
    }

    const status = request.nextUrl.searchParams.get('status')?.trim();
    const priority = request.nextUrl.searchParams.get('priority')?.trim();
    const scope = request.nextUrl.searchParams.get('scope')?.trim();
    const limit = Number(request.nextUrl.searchParams.get('limit') || '0');
    let query = context.supabase.from('maintenance_work_orders').select('*').eq('organization_id', context.organizationId).order('created_at', { ascending: false });
    if (workshopScope.isWorkshopHead) {
      query = query.or(workshopHeadOrderFilter(workshopScope));
    } else if (executionScope.execution && executionScope.personId) {
      query = query.eq('assigned_person_id', executionScope.personId);
    }
    if (status) query = query.eq('status', status);
    if (priority) query = query.eq('priority', priority);
    if (scope === 'operational') query = query.not('created_by', 'is', null);
    if (scope === 'historical') query = query.is('created_by', null);
    if (Number.isFinite(limit) && limit > 0) query = query.limit(limit);
    const { data, error } = await query;
    if (error) throw error;
    const rows = ((data || []) as WorkOrderRow[]).filter((row) => !isExplicitDemoRecord(row));
    const [assetMap, reviewMap] = await Promise.all([
      loadAssetMap(context, rows),
      loadReviewMap(context, rows),
    ]);
    return NextResponse.json({
      workOrders: rows.map((row) => mapWorkOrder(
        row,
        row.canonical_asset_id ? assetMap.get(row.canonical_asset_id) : null,
        reviewMap.get(row.id) || null,
      )),
      canonical: true,
      assignedOnly: executionScope.execution && !workshopScope.isWorkshopHead,
      workshopSite: workshopScope.isWorkshopHead ? workshopScope.site : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron obtener las órdenes de trabajo';
    console.error('[maintenance/work-orders:get]', error);
    return NextResponse.json({ workOrders: [], error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  try {
    const body = (await request.json()) as WorkOrderPayload;
    const canonicalAssetId = body.canonicalAssetId || body.canonical_asset_id || null;
    const workType = body.workType || body.work_type || 'corrective';
    const isGeneralWork = workType === 'general';
    const isEmergencyWork = workType === 'emergency';
    const generalWorkConfirmed = body.generalWorkConfirmed === true;
    const scopeViolation = workOrderScopeViolation({ canonicalAssetId, isGeneralWork, generalWorkConfirmed });
    if (scopeViolation === 'GENERAL_WITH_ASSET') return NextResponse.json({ error: 'Quita el equipo antes de cambiar a trabajo general del taller' }, { status: 400 });
    if (scopeViolation === 'GENERAL_NOT_CONFIRMED') return NextResponse.json({ error: 'Confirma explícitamente que es un trabajo general del taller' }, { status: 400 });
    if (scopeViolation === 'ASSET_REQUIRED') return NextResponse.json({ error: isEmergencyWork ? 'Una OTe debe quedar asociada a un equipo' : 'Selecciona un equipo o elige trabajo general del taller' }, { status: 400 });
    const detectedAtRaw = body.detectedAt || body.detected_at || null;
    let detectedAtIso: string | null = null;
    if (isEmergencyWork) {
      if (!detectedAtRaw) return NextResponse.json({ error: 'Indica cuándo se detectó la emergencia' }, { status: 400 });
      const detectedMs = Date.parse(detectedAtRaw);
      const nowMs = Date.now();
      if (!Number.isFinite(detectedMs)) return NextResponse.json({ error: 'La hora de detección de la OTe no es válida' }, { status: 400 });
      if (detectedMs > nowMs + 5 * 60 * 1000) return NextResponse.json({ error: 'La detección de la OTe no puede estar en el futuro' }, { status: 400 });
      if (detectedMs < nowMs - 30 * 24 * 60 * 60 * 1000) return NextResponse.json({ error: 'La detección de la OTe no puede tener más de 30 días' }, { status: 400 });
      detectedAtIso = new Date(detectedMs).toISOString();
    }
    const reviewId = body.reviewId || body.review_id || null;
    let assignedPersonId = body.assignedPersonId || body.assigned_person_id || null;
    const requestedMaterials = body.requestedMaterials || body.requested_materials || null;
    const materials = body.materials || [];
    const creationRequestId = request.headers.get('idempotency-key')?.trim() || null;
    const planningDecisionId = body.planningDecisionId || null;
    if(planningDecisionId && (!UUID_PATTERN.test(planningDecisionId) || creationRequestId!==planningDecisionId)) return NextResponse.json({error:'Referencia de planificación inválida'},{status:400});
    if (reviewId && !canonicalAssetId) return NextResponse.json({ error: 'Una revisión de equipo debe conservar su equipo asociado' }, { status: 400 });
    if (!body.title?.trim()) return NextResponse.json({ error: 'Describe brevemente el trabajo a realizar' }, { status: 400 });
    if (!context.authUserId) {
      return NextResponse.json(
        { error: 'La identidad autenticada no está vinculada al perfil operacional' },
        { status: 409 }
      );
    }

    const creationCapability = await getMaintenanceWorkOrderCreationCapability(context);
    const workshopScope = await resolveWorkshopHeadScope(context);
    if (workshopScope.isWorkshopHead && !workshopScope.personId) {
      return NextResponse.json({ error: 'Tu cargo debe estar vinculado a una persona activa para crear OT.' }, { status: 403 });
    }
    const canCreateRequestedType = isEmergencyWork
      ? creationCapability.canCreateEmergency
      : (creationCapability.canCreate || creationCapability.canCreateSelf);
    if (!canCreateRequestedType) {
      return NextResponse.json(
        { error: isEmergencyWork ? 'Tu cargo no tiene autorización para crear OTe.' : 'Tu cargo no tiene autorización para crear órdenes de trabajo de mantenimiento.' },
        { status: 403 }
      );
    }

    if ((isEmergencyWork && creationCapability.emergencySelfAssignOnly) || (!isEmergencyWork && creationCapability.canCreateSelf && !creationCapability.canCreate)) {
      assignedPersonId = creationCapability.personId;
    }

    if (!assignedPersonId) {
      return NextResponse.json({ error: 'Selecciona primero al responsable de la OT' }, { status: 400 });
    }

    const { data: assignedPerson, error: assignedPersonError } = await context.supabase
      .from('people')
      .select('id,full_name,role_title')
      .eq('organization_id', context.organizationId)
      .eq('id', assignedPersonId)
      .eq('employment_status', 'active')
      .not('profile_id', 'is', null)
      .maybeSingle();
    if (assignedPersonError) throw assignedPersonError;
    if (!assignedPerson) {
      return NextResponse.json({ error: 'La persona seleccionada no está disponible como responsable' }, { status: 400 });
    }
    if (workshopScope.isWorkshopHead) {
      const assigneeSite = workshopSiteFromRoleTitle(assignedPerson.role_title);
      if (assigneeSite && assigneeSite !== workshopScope.site) {
        return NextResponse.json({ error: 'El ejecutor pertenece a otra mina.' }, { status: 403 });
      }
    }

    let asset: CanonicalAssetRow | null = null;
    if (canonicalAssetId) {
      const { data: assetRow, error: assetError } = await context.supabase
        .from('maintenance_canonical_assets_v1')
        .select('id,asset_code,name,asset_type,is_active')
        .eq('organization_id', context.organizationId)
        .eq('id', canonicalAssetId)
        .eq('is_active', true)
        .maybeSingle();
      if (assetError) throw assetError;
      if (!assetRow) return NextResponse.json({ error: 'Equipo no encontrado o inactivo' }, { status: 404 });
      asset = assetRow as CanonicalAssetRow;
      if (workshopScope.isWorkshopHead) {
        const { data: canonicalAsset, error: siteError } = await context.supabase
          .from('canonical_assets_current').select('location')
          .eq('organization_id', context.organizationId)
          .eq('id', canonicalAssetId).maybeSingle();
        if (siteError) throw siteError;
        const assetSite = workshopSiteFromKnownLocation(canonicalAsset?.location);
        if (assetSite && assetSite !== workshopScope.site) {
          return NextResponse.json({ error: 'El equipo está registrado en otra mina.' }, { status: 403 });
        }
      }
    }

    if (reviewId) {
      const { data: review, error: reviewError } = await context.supabase
        .from('drilling_maintenance_review_queue_v1')
        .select('review_id,canonical_asset_id,review_reason,review_status,linked_work_order_id')
        .eq('organization_id', context.organizationId)
        .eq('review_id', reviewId)
        .maybeSingle();
      if (reviewError) throw reviewError;
      if (!review) return NextResponse.json({ error: 'Revisión operacional no encontrada' }, { status: 404 });
      if (review.canonical_asset_id !== canonicalAssetId) {
        return NextResponse.json({ error: 'La revisión no corresponde al equipo seleccionado' }, { status: 409 });
      }
      if (review.review_reason !== 'out_of_service' && review.review_status === 'pending') {
        return NextResponse.json({ error: 'La revisión debe ser aceptada antes de crear la orden' }, { status: 409 });
      }

      if (typeof process !== 'undefined' && process.env.VERCEL_ENV === 'preview') {
        // The organization context enforces isolated preview credentials. Initial
        // review creation and assignment share one SQL transaction, so a
        // failed assignment never leaves a newly created unassigned OT.
        const capability = await context.supabase.rpc('motil_assignment_preview_ready_v2');
        if (capability.error || capability.data !== true) {
          return NextResponse.json({ error: 'La asignación segura aún no está habilitada en este preview aislado.' }, { status: 503 });
        }
        const candidate = await context.supabase.rpc('motil_create_review_work_order_assigned_preview_v2', {
          p_org: context.organizationId, p_review: reviewId, p_asset: canonicalAssetId,
          p_person: assignedPerson.id, p_auth_creator: context.authUserId, p_title: body.title.trim(),
          p_work_type: workType, p_priority: body.priority || 'critical',
          p_scheduled: body.scheduledDate || body.scheduled_date || null,
          p_description: body.description?.trim() || null,
        });
        if (candidate.error) {
          const messages: Record<string,string> = {
            ASSIGNMENT_PREVIEW_UNAVAILABLE:'La asignación segura no está habilitada en este entorno.',
            ASSIGNMENT_REVIEW_CHANGED:'La revisión cambió. Actualiza antes de continuar.',
            ASSIGNMENT_REVIEW_ALREADY_ASSIGNED:'La revisión ya tiene una OT con otro responsable. Abre esa OT para una reasignación explícita.',
            ASSIGNMENT_REVIEW_INVALID:'No se pudo confirmar la revisión y el equipo de esta organización.',
            ASSIGNMENT_PERSON_INVALID:'El responsable no está disponible como persona operativa activa.',
            ASSIGNMENT_INPUT_INVALID:'Revisa los datos de creación y asignación.',
            ASSIGNMENT_SUPPORT_CONFLICT:'El responsable está registrado como apoyo o el registro de apoyos requiere revisión.',
            ASSIGNMENT_ORDER_FROZEN:'La OT ya tiene ejecución o cierre registrados y no admite una nueva asignación.',
            CLOSE_ORDER_SCOPE_DENIED:'La OT no pertenece al registro operativo de esta organización.',
            CLOSE_ACTOR_DENIED:'No tienes autorización para crear o asignar esta OT.',
            CLOSE_IDENTITY_UNCONFIRMED:'Tu identidad operativa no está confirmada.',
            CLOSE_WORKSHOP_DENIED:'La revisión, equipo o responsable está fuera de tu faena.',
          };
          const code=String(candidate.error.message||'');
          if(Object.hasOwn(messages,code))return NextResponse.json({error:messages[code],code},{status:candidate.error.code==='42501'?403:candidate.error.code==='22023'?400:code==='ASSIGNMENT_PREVIEW_UNAVAILABLE'?503:409});
          return NextResponse.json({error:'No se pudo confirmar la creación y asignación. Actualiza la revisión antes de reintentar.'},{status:503});
        }
        const receipt = candidate.data;
        const assigned = receipt?.data as WorkOrderRow | undefined;
        if (!assigned?.id || assigned.assigned_person_id!==assignedPerson.id || typeof receipt.idempotentReplay!=='boolean') {
          return NextResponse.json({error:'No se pudo confirmar la creación y asignación. Actualiza la revisión antes de reintentar.'},{status:503});
        }
        const response = {
          data: mapWorkOrder(assigned,asset),
          review:{id:reviewId,status:receipt.reviewStatus,linkedWorkOrderId:assigned.id},
          idempotentReplay:receipt.idempotentReplay,
          assignmentConfirmed:true,
        };
        if(receipt.idempotentReplay) {
          // No reassignment, material rewrite or emergency event on a replay,
          // especially if the linked OT has already closed.
          return NextResponse.json(response,{status:200});
        }
        try {
          await recordRequestedMaterials(context,assigned,requestedMaterials);
          await recordStructuredMaterials(context,assigned.id,materials);
          if(isEmergencyWork) await recordEmergencyDetection(context,assigned,detectedAtIso);
          await recordCreationScopeContext(context,request,assigned,generalWorkConfirmed);
          await recordAdminInteractionTiming(context,request,assigned.id);
        } catch {
          // The canonical receipt proves creation+assignment committed. A later
          // ancillary recording failure must not mislead the user into another OT.
          return NextResponse.json({...response,supplementalPending:true,warning:'OT creada y asignada. Revisa en su ficha los materiales o registros complementarios pendientes.'},{status:202});
        }
        return NextResponse.json(response,{status:201});
      }

      const { data: rpcData, error: rpcError } = await context.supabase.rpc('create_work_order_from_operational_review', {
        p_organization_id: context.organizationId,
        p_review_id: reviewId,
        p_created_by: context.authUserId,
        p_title: body.title.trim(),
        p_work_type: workType,
        p_priority: body.priority || 'critical',
        p_scheduled_date: body.scheduledDate || body.scheduled_date || null,
        p_description: body.description?.trim() || null,
      });
      if (rpcError) throw rpcError;
      const result = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      if (!result?.work_order_id) throw new Error('La revisión no devolvió una orden de trabajo válida');

      const { data: linkedOrder, error: linkedOrderError } = await context.supabase
        .from('maintenance_work_orders')
        .select('*')
        .eq('organization_id', context.organizationId)
        .eq('id', result.work_order_id)
        .single();
      if (linkedOrderError) throw linkedOrderError;
      if (workshopScope.isWorkshopHead && linkedOrder.workshop_site && linkedOrder.workshop_site !== workshopScope.site) {
        return NextResponse.json({ error: 'La revisión ya está vinculada a una OT de otra mina.' }, { status: 403 });
      }
      const { data: assignedLinkedOrder, error: assignedLinkedOrderError } = await context.supabase
        .from('maintenance_work_orders')
        .update({
          assigned_person_id: assignedPerson.id,
          assigned_to_name: assignedPerson.full_name,
          ...(workshopScope.isWorkshopHead ? { workshop_site: workshopScope.site } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('organization_id', context.organizationId)
        .eq('id', result.work_order_id)
        .select('*')
        .single();
      if (assignedLinkedOrderError) throw assignedLinkedOrderError;

      await recordRequestedMaterials(context, assignedLinkedOrder as WorkOrderRow, requestedMaterials);
      await recordStructuredMaterials(context, assignedLinkedOrder.id, materials);
      if (isEmergencyWork) {
        await recordEmergencyDetection(context, assignedLinkedOrder as WorkOrderRow, detectedAtIso);
      }
      if (!review.linked_work_order_id) {
        await recordCreationScopeContext(context, request, assignedLinkedOrder as WorkOrderRow, generalWorkConfirmed);
        await recordAdminInteractionTiming(context, request, assignedLinkedOrder.id);
      }

      return NextResponse.json({
        data: mapWorkOrder(assignedLinkedOrder as WorkOrderRow, asset),
        review: {
          id: reviewId,
          status: result.review_status,
          linkedWorkOrderId: result.work_order_id,
        },
      }, { status: review.linked_work_order_id ? 200 : 201 });
    }

    if (!creationRequestId || !UUID_PATTERN.test(creationRequestId)) {
      return NextResponse.json(
        { error: 'La solicitud de creación de OT no tiene una clave de idempotencia válida.' },
        { status: 400 },
      );
    }

    let approvedDecision: {id:string;approved_by:string|null;canonical_asset_id:string|null;assigned_person_id:string|null;title:string;work_type:string;priority:string;scheduled_date:string|null;planned_duration_hours:number|null;description:string|null;linked_work_order_id:string|null} | null = null;
    if(planningDecisionId){
      const {data,error}=await context.supabase.from('maintenance_planning_decisions').select('id,approved_by,canonical_asset_id,assigned_person_id,title,work_type,priority,scheduled_date,planned_duration_hours,description,linked_work_order_id,decision_status').eq('organization_id',context.organizationId).eq('id',planningDecisionId).maybeSingle();
      if(error)throw error;
      if(data?.decision_status==='generated'&&data.linked_work_order_id){const {data:linked,error:linkError}=await context.supabase.from('maintenance_work_orders').select('*').eq('organization_id',context.organizationId).eq('id',data.linked_work_order_id).maybeSingle();if(linkError)throw linkError;if(linked)return NextResponse.json({data:mapWorkOrder(linked as WorkOrderRow,asset),idempotentReplay:true});}
      if(!data||data.decision_status!=='approved'||data.approved_by!==context.authUserId) return NextResponse.json({error:'La planificación no está aprobada por el usuario actual'},{status:403});
      if(data.canonical_asset_id!==canonicalAssetId||data.assigned_person_id!==assignedPersonId||data.title!==body.title?.trim()||data.work_type!==workType||data.priority!==(body.priority||'medium')||data.scheduled_date!==(body.scheduledDate||body.scheduled_date||null)||Number(data.planned_duration_hours||0)!==Number(body.plannedDurationHours??body.planned_duration_hours??0)||String(data.description||'')!==String(body.description||''))return NextResponse.json({error:'La OT no coincide con la planificación aprobada'},{status:409});
      approvedDecision=data;
      if(data.linked_work_order_id){const {data:linked,error:linkedError}=await context.supabase.from('maintenance_work_orders').select('*').eq('organization_id',context.organizationId).eq('id',data.linked_work_order_id).maybeSingle();if(linkedError)throw linkedError;if(linked)return NextResponse.json({data:mapWorkOrder(linked as WorkOrderRow,asset),idempotentReplay:true});}
    }
    const { data: existingRequestOrder, error: existingRequestError } = await context.supabase
      .from('maintenance_work_orders')
      .select('*')
      .eq('organization_id', context.organizationId)
      .eq('created_by', context.authUserId)
      .eq('creation_request_id', creationRequestId)
      .maybeSingle();
    if (existingRequestError) throw existingRequestError;

    if (existingRequestOrder) {
      if (workshopScope.isWorkshopHead && existingRequestOrder.workshop_site !== workshopScope.site) {
        return NextResponse.json({ error: 'La solicitud ya pertenece a otra faena.' }, { status: 403 });
      }
      const replayedOrder = existingRequestOrder as WorkOrderRow;
      if(planningDecisionId&&approvedDecision){
        const {error:linkError}=await context.supabase.from('maintenance_planning_decisions')
          .update({decision_status:'generated',linked_work_order_id:replayedOrder.id,generated_by:context.authUserId,generated_at:new Date().toISOString(),updated_at:new Date().toISOString()})
          .eq('id',approvedDecision.id).eq('organization_id',context.organizationId).eq('decision_status','approved');
        if(linkError)throw linkError;
        const {data:sourceInfo,error:sourceError}=await context.supabase.from('maintenance_planning_decisions').select('source_kind,source_id')
          .eq('id',planningDecisionId).eq('organization_id',context.organizationId).single();
        if(sourceError)throw sourceError;
        if(sourceInfo.source_kind==='official_weekly'){
          const {error:weeklyError}=await context.supabase.from('planning_weekly_work_items').update({linked_work_order_id:replayedOrder.id,updated_at:new Date().toISOString()})
          .eq('id',sourceInfo.source_id).eq('organization_id',context.organizationId);
          if(weeklyError)throw weeklyError;
        }
      }
      await recordRequestedMaterials(context, replayedOrder, requestedMaterials);
      await recordStructuredMaterials(context, replayedOrder.id, materials);
      if (isEmergencyWork) {
        await recordEmergencyDetection(context, replayedOrder, detectedAtIso);
      }
      return NextResponse.json(
        {
          data: mapWorkOrder(replayedOrder, asset),
          idempotentReplay: true,
        },
        { status: 200 },
      );
    }

    const assignedPersonName = assignedPerson.full_name;

    const year = new Date().getFullYear();
    const prefix = isEmergencyWork ? `OTE-${year}-` : `OT-${year}-`;
    const plannedHours = Number(body.plannedDurationHours ?? body.planned_duration_hours ?? 0);
    const meterReading = body.meterReading ?? body.meter_reading ?? null;

    const { data: latestOrder, error: latestOrderError } = await context.supabase
      .from('maintenance_work_orders')
      .select('work_order_number')
      .eq('organization_id', context.organizationId)
      .like('work_order_number', `${prefix}%`)
      .order('work_order_number', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestOrderError) throw latestOrderError;

    const latestSequence = Number.parseInt(String(latestOrder?.work_order_number || '').slice(prefix.length), 10);
    let nextSequence = Number.isFinite(latestSequence) ? latestSequence + 1 : 1;
    let createdOrder: WorkOrderRow | null = null;
    let idempotentReplay = false;

    for (let attempt = 0; attempt < 3 && !createdOrder; attempt += 1) {
      const workOrderNumber = `${prefix}${String(nextSequence).padStart(4, '0')}`;
      const { data: insertedOrder, error: insertError } = await context.supabase
        .from('maintenance_work_orders')
        .insert({
          organization_id: context.organizationId,
          work_order_number: workOrderNumber,
          canonical_asset_id: canonicalAssetId,
          asset_id: null,
          assigned_person_id: assignedPersonId,
          ...(workshopScope.isWorkshopHead ? { workshop_site: workshopScope.site } : {}),
          title: body.title.trim(),
          description: body.description?.trim() || null,
          work_type: workType,
          status: 'open',
          priority: isEmergencyWork ? 'critical' : (body.priority || 'medium'),
          scheduled_date: body.scheduledDate || body.scheduled_date || null,
          planned_duration_hours: Number.isFinite(plannedHours) ? plannedHours : 0,
          assigned_to_name: assignedPersonName,
          meter_reading: meterReading === null || meterReading === '' ? null : Number(meterReading),
          meter_unit: body.meterUnit || body.meter_unit || null,
          cost_center_id: body.costCenterId || body.cost_center_id || null,
          creation_request_id: creationRequestId,
          ...(planningDecisionId ? { planning_decision_id: planningDecisionId } : {}),
          created_by: context.authUserId,
          updated_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      if (!insertError) {
        createdOrder = insertedOrder as WorkOrderRow;
        break;
      }

      if (insertError.code !== '23505') throw insertError;

      const { data: concurrentOrder, error: concurrentOrderError } = await context.supabase
        .from('maintenance_work_orders')
        .select('*')
        .eq('organization_id', context.organizationId)
        .eq('created_by', context.authUserId)
        .eq('creation_request_id', creationRequestId)
        .maybeSingle();
      if (concurrentOrderError) throw concurrentOrderError;
      if (concurrentOrder) {
        createdOrder = concurrentOrder as WorkOrderRow;
        idempotentReplay = true;
        break;
      }

      nextSequence += 1;
    }

    if (!createdOrder) {
      throw new Error('No se pudo reservar un número único para la orden de trabajo. Intenta nuevamente.');
    }

    if(approvedDecision){
      const {error:decisionError}=await context.supabase.from('maintenance_planning_decisions').update({decision_status:'generated',linked_work_order_id:createdOrder.id,generated_by:context.authUserId,generated_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',approvedDecision.id).eq('organization_id',context.organizationId).eq('decision_status','approved');
      if(decisionError)throw decisionError;
    }
    if(planningDecisionId){
      const {data:sourceDecision,error:sourceError}=await context.supabase.from('maintenance_planning_decisions').select('source_kind,source_id').eq('id',planningDecisionId).eq('organization_id',context.organizationId).single();
      if(sourceError)throw sourceError;
      if(sourceDecision.source_kind==='official_weekly'){
        const {error:linkedSourceError}=await context.supabase.from('planning_weekly_work_items').update({linked_work_order_id:createdOrder.id,updated_at:new Date().toISOString()}).eq('id',sourceDecision.source_id).eq('organization_id',context.organizationId);
        if(linkedSourceError)throw linkedSourceError;
      }
    }
    await recordRequestedMaterials(context, createdOrder, requestedMaterials);
    await recordStructuredMaterials(context, createdOrder.id, materials);
    if (isEmergencyWork) {
      await recordEmergencyDetection(context, createdOrder, detectedAtIso);
    }
    if (!idempotentReplay) {
      await recordCreationScopeContext(context, request, createdOrder, generalWorkConfirmed);
      await recordAdminInteractionTiming(context, request, createdOrder.id);
    }
    return NextResponse.json(
      {
        data: mapWorkOrder(createdOrder, asset),
        idempotentReplay,
      },
      { status: idempotentReplay ? 200 : 201 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo crear la orden de trabajo';
    console.error('[maintenance/work-orders:post]', error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
