export const dynamic = 'force-dynamic';

import { proposePreventivePlanPreview } from '@/lib/maintenance/generate-preventive-preview';
import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import { MODULE_KEYS, requireModuleAccess } from '@/lib/api/module-access';

import { standardPlanAuthoringRpc, standardPlanAuthoringError } from '@/lib/maintenance/standard-plan-authoring-preview';

const text = (value: unknown) => String(value ?? '').trim();
const num = (value: unknown) => Number(value ?? 0);

export async function GET(request: NextRequest) {
  const access = await requireModuleAccess(request, MODULE_KEYS.MANT_OPERACIONES);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  const scheduleId = text(request.nextUrl.searchParams.get('scheduleId'));
  if (!scheduleId) return NextResponse.json({ error: 'Falta scheduleId.' }, { status: 400 });

  try {
    const { data: schedule, error: scheduleError } = await context.supabase
      .from('preventive_maintenance_schedules')
      .select('id,task_name,description,frequency_hours,estimated_duration_hours,canonical_asset_id,source_reference')
      .eq('organization_id', context.organizationId)
      .eq('id', scheduleId)
      .maybeSingle();
    if (scheduleError) throw scheduleError;
    if (!schedule) return NextResponse.json({ error: 'Pauta preventiva no encontrada.' }, { status: 404 });

    const { data: applications, error: applicationError } = await context.supabase
      .from('maintenance_standard_job_plan_applications')
      .select('plan_id,status,created_at')
      .eq('organization_id', context.organizationId)
      .eq('preventive_schedule_id', scheduleId)
      .order('created_at', { ascending: false });
    if (applicationError) throw applicationError;

    const planId = applications?.[0]?.plan_id || null;
    let plan: any = null;
    let steps: any[] = [];
    let materials: any[] = [];
    if (planId) {
      const [planResult, stepsResult, materialsResult] = await Promise.all([
        context.supabase.from('maintenance_standard_job_plans').select('*').eq('organization_id', context.organizationId).eq('id', planId).maybeSingle(),
        context.supabase.from('maintenance_standard_job_plan_steps').select('*').eq('organization_id', context.organizationId).eq('plan_id', planId).order('sequence_no'),
        context.supabase.from('maintenance_standard_job_plan_materials').select('*').eq('organization_id', context.organizationId).eq('plan_id', planId),
      ]);
      if (planResult.error) throw planResult.error;
      if (stepsResult.error) throw stepsResult.error;
      if (materialsResult.error) throw materialsResult.error;
      plan = planResult.data;
      steps = stepsResult.data || [];
      materials = materialsResult.data || [];
    }

    return NextResponse.json({ schedule, plan, steps, materials, canEdit: access.canWrite });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'No se pudo cargar el plan progresivo.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const action = text(body?.action);
  const moduleKey = action === 'approve' ? MODULE_KEYS.MANT_GERENCIAL : MODULE_KEYS.MANT_OPERACIONES;
  const access = await requireModuleAccess(request, moduleKey, true);
  if (!access.authorized) return access.response;
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;

  try {
    if (action === 'propose') {
      const scheduleId=text(body?.scheduleId);
      if(!scheduleId)return NextResponse.json({error:'Falta scheduleId.'},{status:400});
      return proposePreventivePlanPreview(context,scheduleId);
    }

    const planId = text(body?.planId);
    const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(planId)) return NextResponse.json({error:'Falta planId válido.'},{status:400});
    const actor={p_org:context.organizationId,p_actor:context.userId,p_plan:planId};
    if (action === 'add_step') {
      const title = text(body?.title);
      if (!title) return NextResponse.json({ error: 'El paso requiere título.' }, { status: 400 });
      if(body?.estimatedMinutes!=null&&text(body.estimatedMinutes)!==''&&(!Number.isFinite(num(body.estimatedMinutes))||num(body.estimatedMinutes)<0))return NextResponse.json({error:'Tiempo estimado inválido.'},{status:400});
      const stepId=await standardPlanAuthoringRpc(context.supabase,'motil_add_standard_plan_step_preview_v1',{
        ...actor,p_title:title,p_instructions:text(body?.instructions)||null,p_control_requirement:text(body?.controlRequirement)||null,
        p_required_document_reference:null,p_estimated_minutes:body?.estimatedMinutes?num(body.estimatedMinutes):null,
      });
      return NextResponse.json({ok:true,stepId});
    }
    if (action === 'add_material') {
      const productCode=text(body?.productCode),quantity=num(body?.quantityRequired);
      if(!productCode||!Number.isFinite(quantity)||quantity<=0)return NextResponse.json({error:'Indica producto canónico y cantidad válida.'},{status:400});
      const product=await standardPlanAuthoringRpc(context.supabase,'motil_add_standard_plan_material_preview_v1',{
        ...actor,p_product_code:productCode,p_quantity:quantity,p_notes:text(body?.notes)||null,p_bom:null,
      });
      return NextResponse.json({ok:true,product});
    }
    if (action === 'approve') {
      const id=await standardPlanAuthoringRpc(context.supabase,'motil_change_standard_plan_status_preview_v1',{...actor,p_status:'approved',p_module:'mant_gerencial'});
      return NextResponse.json({ok:true,planId:id});
    }
    return NextResponse.json({ error: 'Acción inválida.' }, { status: 400 });
  } catch (error) {
    const result=standardPlanAuthoringError(error);return NextResponse.json(result.body,{status:result.status});
  }
}

