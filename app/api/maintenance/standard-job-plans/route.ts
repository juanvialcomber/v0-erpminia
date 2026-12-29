export const dynamic = 'force-dynamic';

import { applyPreventivePlanPreview } from '@/lib/maintenance/generate-preventive-preview';
import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';
import { atomicClosePreviewAllowed, atomicCloseUnavailable, atomicWriterError } from '@/lib/maintenance/atomic-close-api.mjs';
import { standardPlanAuthoringRpc, standardPlanAuthoringError } from '@/lib/maintenance/standard-plan-authoring-preview';
import { applyStandardJobPlanToWorkOrder } from '@/lib/maintenance/apply-standard-job-plan';

const text = (value: unknown) => String(value ?? '').trim();
const num = (value: unknown) => Number(value ?? 0);

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const canonical = context.supabase.schema('canonical');

  try {
    const [{ data: plans, error: plansError }, { data: applications, error: applicationsError }] = await Promise.all([
      context.supabase.from('maintenance_standard_job_plans').select('*').eq('organization_id', context.organizationId).order('updated_at', { ascending: false }),
      context.supabase.from('maintenance_standard_job_plan_applications').select('*').eq('organization_id', context.organizationId).eq('status', 'active'),
    ]);
    if (plansError) throw plansError;
    if (applicationsError) throw applicationsError;

    const planIds = (plans || []).map((row: any) => row.id);
    const assetIds = [...new Set((plans || []).map((row: any) => row.canonical_asset_id).filter(Boolean))];
    const [{ data: steps }, { data: materials }, { data: assets }, { data: products }] = await Promise.all([
      planIds.length ? context.supabase.from('maintenance_standard_job_plan_steps').select('*').eq('organization_id', context.organizationId).in('plan_id', planIds).order('sequence_no') : Promise.resolve({ data: [] }),
      planIds.length ? context.supabase.from('maintenance_standard_job_plan_materials').select('*').eq('organization_id', context.organizationId).in('plan_id', planIds) : Promise.resolve({ data: [] }),
      assetIds.length ? canonical.from('assets').select('id,asset_code,name,asset_type').eq('organization_id', context.organizationId).in('id', assetIds) : Promise.resolve({ data: [] }),
      Promise.resolve({ data: [] as any[] }),
    ]);

    const productIds = [...new Set((materials || []).map((row: any) => row.canonical_product_id).filter(Boolean))];
    let productRows: any[] = products || [];
    if (productIds.length) {
      const { data } = await canonical.from('products').select('id,product_code,name,unit').eq('organization_id', context.organizationId).in('id', productIds);
      productRows = data || [];
    }
    const assetMap = new Map((assets || []).map((row: any) => [row.id, row]));
    const productMap = new Map(productRows.map((row: any) => [row.id, row]));

    const items = (plans || []).map((plan: any) => ({
      ...plan,
      proposal_source: plan.proposed_by ? 'human' : 'motil',
      asset: plan.canonical_asset_id ? assetMap.get(plan.canonical_asset_id) || null : null,
      steps: (steps || []).filter((row: any) => row.plan_id === plan.id),
      materials: (materials || []).filter((row: any) => row.plan_id === plan.id).map((row: any) => ({ ...row, product: productMap.get(row.canonical_product_id) || null })),
      applications: (applications || []).filter((row: any) => row.plan_id === plan.id),
    }));

    return NextResponse.json({
      counts: {
        total: items.length,
        approved: items.filter((row: any) => row.status === 'approved').length,
        proposed: items.filter((row: any) => row.status === 'proposed').length,
        activeApplications: (applications || []).length,
      },
      items,
      canEdit: access.canWrite,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'No se pudieron cargar los planes estándar.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const body = await request.json().catch(() => null);
  const action = text(body?.action) || 'create';

  try {
    if (action === 'apply_work_order') {
      if (process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)) { const result=atomicCloseUnavailable(); return NextResponse.json(result.body,{status:result.status}); }
      const planId = text(body?.planId);
      const workOrderId = text(body?.workOrderId);
      if (!planId || !workOrderId) return NextResponse.json({ error: 'Selecciona plan y orden de trabajo.' }, { status: 400 });
      const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if(!uuid.test(planId)||!uuid.test(workOrderId)) return NextResponse.json({error:'Plan u OT inválidos.'},{status:400});
      try {
        const result = await applyStandardJobPlanToWorkOrder({ supabase: context.supabase, organizationId: context.organizationId, userId: context.userId, planId, workOrderId });
        return NextResponse.json({ ok: true, ...result });
      } catch (error) {
        const code=String((error as {message?:string})?.message||'');
        const messages:Record<string,string>={
          STANDARD_PLAN_NOT_APPROVED:'El plan estándar debe estar aprobado antes de aplicarlo.',
          STANDARD_PLAN_ASSET_MISMATCH:'El plan estándar está aprobado para otro equipo.',
          STANDARD_PLAN_ALREADY_ACTIVE:'La orden ya tiene otro plan estándar activo.',
          STANDARD_PLAN_MATERIAL_INVALID:'No se pudo verificar un material del plan y su inventario canónico.',
        };
        if(Object.hasOwn(messages,code)) return NextResponse.json({error:messages[code],code},{status:409});
        const result=atomicWriterError(error);
        return NextResponse.json(result.body,{status:result.status});
      }
    }

    if (action === 'apply_preventive') {
      const planId=text(body?.planId),preventiveId=text(body?.preventiveId);
      if(!planId||!preventiveId)return NextResponse.json({error:'Selecciona plan y preventivo.'},{status:400});
      return applyPreventivePlanPreview(context,preventiveId,planId);
    }

    const planCode = text(body?.planCode);
    const name = text(body?.name);
    const workType = text(body?.workType);
    const reason = text(body?.reason);
    const steps = Array.isArray(body?.steps) ? body.steps : [];
    const materials = Array.isArray(body?.materials) ? body.materials : [];
    if (!planCode || !name || !workType || !reason || steps.length === 0) return NextResponse.json({ error: 'Completa código, nombre, tipo de trabajo, fundamento y al menos un paso.' }, { status: 400 });
    if(steps.some((step:any)=>!text(step?.title)))return NextResponse.json({error:'Cada paso requiere un título.'},{status:400});
    if(materials.some((m:any)=>!text(m?.productCode)||!Number.isFinite(num(m?.quantityRequired))||num(m?.quantityRequired)<=0))return NextResponse.json({error:'Cada material requiere código canónico y cantidad mayor a cero.'},{status:400});
    const payload={
      planCode,name,workType,reason,assetCode:text(body?.assetCode)||null,assetType:text(body?.assetType)||null,
      estimatedDurationHours:text(body?.estimatedDurationHours)||null,laborPeopleRequired:text(body?.laborPeopleRequired)||null,
      skillRequirement:text(body?.skillRequirement)||null,safetyControls:text(body?.safetyControls)||null,
      requiredDocumentReference:text(body?.requiredDocumentReference)||null,evidenceReference:text(body?.evidenceReference)||null,
      steps:steps.map((step:any)=>({title:text(step?.title),instructions:text(step?.instructions)||null,controlRequirement:text(step?.controlRequirement)||null,
        requiredDocumentReference:text(step?.requiredDocumentReference)||null,estimatedMinutes:text(step?.estimatedMinutes)||null})),
      materials:materials.map((m:any)=>({productCode:text(m?.productCode),quantityRequired:text(m?.quantityRequired),bomLineId:text(m?.bomLineId)||null,notes:text(m?.notes)||null})),
    };
    const id=await standardPlanAuthoringRpc(context.supabase,'motil_create_standard_plan_preview_v1',{p_org:context.organizationId,p_actor:context.userId,p_payload:payload});
    return NextResponse.json({ok:true,id,status:'proposed'},{status:201});
  } catch (error) {
    const result=standardPlanAuthoringError(error);return NextResponse.json(result.body,{status:result.status});
  }
}

export async function PATCH(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const body = await request.json().catch(() => null);
  const id = text(body?.id);
  const status = text(body?.status);
  if (!id || !['approved','rejected','inactive'].includes(status)) return NextResponse.json({ error: 'Cambio de estado inválido.' }, { status: 400 });
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if(!uuid.test(id))return NextResponse.json({error:'Plan inválido.'},{status:400});
  try {
    await standardPlanAuthoringRpc(context.supabase,'motil_change_standard_plan_status_preview_v1',{p_org:context.organizationId,p_actor:context.userId,p_plan:id,p_status:status,p_module:'mant_operaciones'});
    return NextResponse.json({ok:true,status});
  } catch(error) {
    const result=standardPlanAuthoringError(error);return NextResponse.json(result.body,{status:result.status});
  }
}
