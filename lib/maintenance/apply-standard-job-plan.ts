import { atomicClosePreviewAllowed } from './atomic-close-api.mjs';
type ApplyInput = {
  supabase: any;
  organizationId: string;
  userId: string;
  planId: string;
  workOrderId: string;
};

export async function applyStandardJobPlanToWorkOrder(input: ApplyInput) {
  if (process.env.VERCEL_ENV !== 'production' && !atomicClosePreviewAllowed(process.env)) {
    throw new Error('CLOSE_PREVIEW_UNAVAILABLE');
  }
  const readiness = await input.supabase.rpc('motil_standard_plan_apply_preview_ready_v1');
  if (readiness.error || readiness.data !== true) {
    throw new Error('CLOSE_PREVIEW_UNAVAILABLE');
  }
  const { data, error } = await input.supabase.rpc('motil_apply_standard_plan_preview_v1', {
    p_org: input.organizationId,
    p_ot: input.workOrderId,
    p_plan: input.planId,
    p_actor: input.userId,
  });
  if (error) throw error;
  if (!Number.isSafeInteger(data?.createdRequirements) || data.createdRequirements < 0) {
    throw new Error('STANDARD_PLAN_RESULT_UNKNOWN');
  }
  return { createdRequirements: data.createdRequirements as number };
}
