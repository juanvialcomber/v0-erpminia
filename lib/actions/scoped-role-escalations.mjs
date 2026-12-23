// Read-time policy pruning only. The canonical escalation view still owns
// visibility, SLA timing, priority and every organization/cargo boundary.
export async function loadScopedRoleEscalations(supabase, organizationId, cargoId, cargoName, columns) {
  if (!cargoName) return { data: [], error: null };

  const policies = await supabase
    .from('operational_task_sla_policies')
    .select('domain,severity')
    .eq('enabled', true)
    .eq('responsibility', 'owner')
    .eq('escalation_cargo_name', cargoName)
    .not('escalation_hours', 'is', null);

  // An unavailable policy source must never be interpreted as no escalations.
  if (policies.error) return { data: null, error: policies.error };
  if (!policies.data) return { data: null, error: { code: 'POLICY_SOURCE_UNAVAILABLE' } };
  if (policies.data.length === 0) return { data: [], error: null };

  const domains = [...new Set(policies.data.map(policy => policy.domain))];
  const severities = [...new Set(policies.data.map(policy => policy.severity))];
  // This is a superset of the exact policy pairs; the canonical view applies
  // the pairwise SLA and target-cargo rules, including future and self exclusions.
  return supabase
    .from('role_task_escalations_v1')
    .select(columns)
    .eq('organization_id', organizationId)
    .eq('cargo_id', cargoId)
    .in('domain', domains)
    .in('severity', severities);
}
