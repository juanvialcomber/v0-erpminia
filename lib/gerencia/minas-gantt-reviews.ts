import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { minasGanttItems } from './gantt-progress';
import type { MinasGanttReview, MinasGanttTask } from './minas-gantt-types';
import type { MiningPlanningRole } from '@/lib/dashboard/mining-planning-home.mjs';

export const minasGanttReviewColumns = 'id,unit_key,work_item_key,due_on,decision,reviewer_name,comment,evidence_reference,created_at';

export async function readMinasGanttReviews(context: OrganizationSuccessContext, items = minasGanttItems) {
  try {
    const results = await Promise.all(items.map(item => context.supabase
      .from('gantt_acceptance_reviews').select(minasGanttReviewColumns)
      .eq('organization_id', context.organizationId).eq('unit_key', 'minas_hito').eq('work_item_key', item.key)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .limit(5).overrideTypes<MinasGanttReview[], { merge: false }>()));
    if (results.some(result => result.error || !result.data)) return null;
    return results.flatMap(result => result.data ?? []);
  } catch {
    return null;
  }
}

export async function readMinasGanttTasks(context: OrganizationSuccessContext, role: MiningPlanningRole, day: string): Promise<MinasGanttTask[] | null> {
  const roleKey = role === 'mining_planning_lead' ? 'planning_lead' : 'planning_assistant';
  const items = minasGanttItems.filter(item => item.assigneeRoleKeys.includes(roleKey));
  const reviews = await readMinasGanttReviews(context, items);
  if (!reviews) return null;
  return items.flatMap<MinasGanttTask>(item => {
    const latest = reviews.find(review => review.work_item_key === item.key);
    if (latest?.decision === 'accepted') return [];
    const dueOn = latest?.due_on ?? item.endsOn;
    const status = latest?.decision === 'changes_requested' ? 'changes_requested' : item.state;
    return [{ key: item.key, title: item.title, group: item.group, dueOn, status, overdue: dueOn < day }];
  }).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.key.localeCompare(b.key));
}
