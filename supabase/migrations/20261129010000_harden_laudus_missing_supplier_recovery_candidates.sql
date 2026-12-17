-- Keep historical supplier candidates behind the same server-side finance gate
-- as the source Laudus quality views. The candidate view is evidence only and
-- must never be directly readable or writable through PostgREST roles.
alter view public.laudus_missing_supplier_recovery_candidates_v2
  set (security_invoker = true);

revoke all on table public.laudus_missing_supplier_recovery_candidates_v2
  from public, anon, authenticated;

grant select on table public.laudus_missing_supplier_recovery_candidates_v2
  to service_role;

comment on view public.laudus_missing_supplier_recovery_candidates_v2 is
  'Evidencia historica de candidatos CxP sin proveedor; lectura exclusiva de servicio, sin promocion ni mutacion canonica.';
