import type { OrganizationSuccessContext } from '@/lib/api/organization-context';

type Declaration = { actor_id?: string | null; event_at?: string | null; payload?: unknown };

export async function readCloseDelegation(context: OrganizationSuccessContext, workOrderId: string) {
  const { data, error } = await context.supabase.from('work_order_close_delegations')
    .select('work_order_id,organization_id,supervisor_profile_id,authorized_at,expires_at')
    .eq('organization_id', context.organizationId).eq('work_order_id', workOrderId).maybeSingle();
  if (error && !['42P01', 'PGRST205'].includes(error.code)) throw error;
  return data || null;
}

export async function canSignDelegatedClosure(context: OrganizationSuccessContext, workOrderId: string) {
  if (context.role !== 'jefe_mantencion') return false;
  const delegation = await readCloseDelegation(context, workOrderId);
  const now = Date.now();
  if (!delegation || delegation.supervisor_profile_id !== context.userId
      || !(Date.parse(delegation.authorized_at) <= now && now < Date.parse(delegation.expires_at))) return false;
  const { data, error } = await context.supabase.from('people').select('id')
    .eq('organization_id', context.organizationId).eq('profile_id', context.userId)
    .eq('employment_status', 'active').limit(2);
  if (error) throw error;
  return data?.length === 1;
}

export async function validDelegatedDeclaration(context: OrganizationSuccessContext, workOrderId: string, declaration: Declaration | null | undefined) {
  const payload = declaration?.payload as Record<string, unknown> | null | undefined;
  if (payload?.declared_by_closure_supervisor !== true || payload.declared_by_assigned_executor !== false
      || !declaration?.actor_id || !declaration.event_at) return false;
  const delegation = await readCloseDelegation(context, workOrderId);
  const signed = Date.parse(declaration.event_at);
  return Boolean(delegation && declaration.actor_id === delegation.supervisor_profile_id
    && Date.parse(delegation.authorized_at) <= signed && signed < Date.parse(delegation.expires_at));
}
