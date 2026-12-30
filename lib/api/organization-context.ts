import { NextRequest, NextResponse } from 'next/server';
import { atomicClosePreviewAllowed } from '@/lib/maintenance/atomic-close-api.mjs';
import { requireAuth } from '@/lib/api/guard';
import { getSupabaseServerClient } from '@/lib/supabase-server';
import { resolveWorkshopHeadScope, workshopHeadCanAccessOrder } from '@/lib/maintenance/workshop-site-scope';

const maintenanceWriteRoles = new Set([
  'superadmin',
  'admin',
  'operaciones-supervisor',
  'jefe_mantencion',
]);

// These endpoints only persist a user's own non-canonical conversation state.
// Their operational access is enforced by the endpoint's module guard; they do
// not create, alter, close, prioritize, or approve maintenance records.
const maintenanceSelfServiceMutationPaths = new Set([
  '/api/maintenance/senior-assistant',
]);

const productionWriteRoles = new Set([
  'superadmin',
  'admin',
  'operaciones-supervisor',
]);

const productionSelfServiceMutationPaths = new Set([
  // This route requires PROD_OPERACIONES edit permission and validates the original workbook server-side.
  '/api/produccion/import/extraction',
  '/api/produccion/geologia/assistant',
  '/api/produccion/geologia/hypotheses',
  '/api/produccion/geologia/formal-intervals',
  // Both routes enforce PROD_GEOLOGIA edit access before any write.
  '/api/produccion/geologia/testigoteca',
  '/api/produccion/geologia/testigoteca/fotos',
]);

export type OrganizationContext =
  | {
      ok: false;
      response: NextResponse;
    }
  | {
      ok: true;
      organizationId: string;
      userId: string;
      authUserId?: string;
      role?: string;
      userEmail?: string;
      userName?: string;
      supabase: ReturnType<typeof getSupabaseServerClient>;
    };

export type OrganizationSuccessContext = Extract<OrganizationContext, { ok: true }>;

export function isOrganizationSuccessContext(
  context: OrganizationContext
): context is OrganizationSuccessContext {
  return context.ok;
}

function normalizeRole(role?: string | null) {
  return String(role || '').trim().toLowerCase();
}

export function hasMaintenanceWriteRole(role?: string | null) {
  return maintenanceWriteRoles.has(normalizeRole(role));
}

function isMutation(request: NextRequest, prefix: string) {
  return (
    request.nextUrl.pathname.startsWith(prefix) &&
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())
  );
}

function isProductionSelfServiceMutation(request: NextRequest) {
  return (
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase()) &&
    productionSelfServiceMutationPaths.has(request.nextUrl.pathname)
  );
}

function isMaintenanceSelfServiceMutation(request: NextRequest) {
  return (
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase()) &&
    maintenanceSelfServiceMutationPaths.has(request.nextUrl.pathname)
  );
}

function isAssignedWorkOrderExecutionMutation(request: NextRequest) {
  const method = request.method.toUpperCase();
  const path = request.nextUrl.pathname;

  // Creation is authorized inside the canonical work-order route by cargo +
  // mant_operaciones capability. This narrow bypass prevents the legacy
  // coarse role gate from blocking valid mine/workshop leadership cargos.
  if (method === 'POST' && path === '/api/maintenance/work-orders') {
    return true;
  }

  if (method === 'PATCH' && /^\/api\/maintenance\/work-orders\/[^/]+$/.test(path)) {
    return true;
  }

  if (method === 'POST' && /^\/api\/maintenance\/work-orders\/[^/]+\/(timer|switch|close|evidence|standard-plan|offline-notes|fluids)$/.test(path)) {
    return true;
  }

  // Technical-close evidence is limited inside its endpoint to the assigned mechanic;
  // the service-role RPC separately enforces the existing independent reviewer policy.
  if (method === 'POST' && /^\/api\/maintenance\/work-orders\/[^/]+\/reconciliation$/.test(path)) {
    return true;
  }

  // Waste logistics has its own assigned-executor/ED checks; the exact route only.
  if (method === 'PATCH' && /^\/api\/maintenance\/work-orders\/[^/]+\/waste$/.test(path)) {
    return true;
  }
  if (method === 'POST' && /^\/api\/maintenance\/work-orders\/[^/]+\/(?:fluids\/closure|waste)$/.test(path)) {
    return true;
  }

  if (method === 'POST' && path === '/api/maintenance/work-order-runtime-evidence') {
    return true;
  }

  // Exact terrain evidence route only. Its endpoint validates ED, tenant, actor
  // and independent planning reviewer; it never updates canonical meters.
  if ((method === 'POST' || method === 'PATCH') && path === '/api/maintenance/terrain-readings') {
    return true;
  }

  return false;
}

export async function getOrganizationContext(
  request: NextRequest
): Promise<OrganizationContext> {
  // MB-10 draft: previews must not inherit production data credentials for
  // operational writes. Other branch builds and production stay unchanged.
  if(process.env.VERCEL_ENV==='preview' && !['GET','HEAD','OPTIONS'].includes(request.method.toUpperCase()) && !atomicClosePreviewAllowed(process.env)) {
    return {ok:false,response:NextResponse.json({error:'Preview sin aislamiento de base de datos verificado.'},{status:503})};
  }
  const auth = await requireAuth(request);

  if (!auth.authorized || !auth.user || !auth.organizationId) {
    return {
      ok: false,
      response:
        auth.response || NextResponse.json({ error: 'No autorizado' }, { status: 401 }),
    };
  }

  const role = normalizeRole(auth.role);
  if (
    isMutation(request, '/api/maintenance/') &&
    !isMaintenanceSelfServiceMutation(request) &&
    !isAssignedWorkOrderExecutionMutation(request) &&
    !maintenanceWriteRoles.has(role)
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Forbidden: maintenance write role required' },
        { status: 403 }
      ),
    };
  }

  if (
    isMutation(request, '/api/produccion/') &&
    !isProductionSelfServiceMutation(request) &&
    !productionWriteRoles.has(role)
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Forbidden: production write role required' },
        { status: 403 }
      ),
    };
  }

  // The service-role client has no end-user JWT. Forward the already verified
  // application identity so privileged database functions can still enforce
  // organization membership and write an accurate audit actor.
  const supabase = getSupabaseServerClient(auth.user.id);
  let userName = auth.user.full_name || auth.user.email || auth.user.id;

  try {
    const { data: profile } = await supabase
      .from('profiles')
      .select('full_name, first_name, last_name')
      .eq('id', auth.user.id)
      .maybeSingle();

    const profileName =
      profile?.full_name ||
      [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();

    if (profileName) userName = profileName;
  } catch {
    // Keep APIs usable even when profile enrichment fails.
  }

  // Workshop heads must never inherit organization-wide OT access from their ED module grant.
  // Apply to EVERY detail endpoint (read, timer, photos, close, supplies, review, etc.).
  const workOrderPath = request.nextUrl.pathname.match(
    /^\/api\/maintenance\/work-orders\/([0-9a-f-]{36})(?:\/|$)/i,
  );
  if (workOrderPath) {
    try {
      const workshopContext: OrganizationSuccessContext = {
        ok: true,
        organizationId: auth.organizationId,
        userId: auth.user.id,
        authUserId: auth.user.auth_user_id,
        role: auth.role || undefined,
        userEmail: auth.user.email,
        userName,
        supabase,
      };
      const workshop = await resolveWorkshopHeadScope(workshopContext);
      if (workshop.isWorkshopHead) {
        const { data: order, error: scopeError } = await supabase
          .from('maintenance_work_orders')
          .select('workshop_site,assigned_person_id')
          .eq('organization_id', auth.organizationId)
          .eq('id', workOrderPath[1])
          .maybeSingle();
        if (scopeError) throw scopeError;
        if (!order || !workshopHeadCanAccessOrder(workshop, order)) {
          return { ok: false, response: NextResponse.json({ error: 'OT fuera de tu faena' }, { status: 403 }) };
        }
      }
    } catch (error) {
      return {
        ok: false,
        response: NextResponse.json({
          error: error instanceof Error ? error.message : 'No se pudo verificar el acceso por faena',
        }, { status: 500 }),
      };
    }
  }

  return {
    ok: true,
    organizationId: auth.organizationId,
    userId: auth.user.id,
    authUserId: auth.user.auth_user_id,
    role: auth.role || undefined,
    userEmail: auth.user.email,
    userName,
    supabase,
  };
}

