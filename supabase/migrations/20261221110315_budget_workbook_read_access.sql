-- Named, organization-scoped read access to the 2027 workbook only.
-- Existing finance authorizations remain unchanged; these grants confer no write permission.
create table public.budget_workbook_read_grants (
  organization_id uuid not null references public.organizations(id),
  profile_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (organization_id, profile_id)
);
alter table public.budget_workbook_read_grants enable row level security;
revoke all on public.budget_workbook_read_grants from public, anon, authenticated, service_role;
grant select on public.budget_workbook_read_grants to service_role;

create function public.budget_workbook_read_access_v1(p_org uuid, p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_actor and p.organization_id = p_org and p.status = 'active'
      and (
        exists (select 1 from public.budget_workbook_read_grants g where g.organization_id=p_org and g.profile_id=p_actor)
        or exists (
          select 1 from public.cargos c join public.role_matrix m on m.cargo_id=c.id
          where c.id=p.cargo_id and c.name='Gerente de Finanzas'
            and m.module_key='fin_finanzas' and m.access_level in ('ED','LEC')
        )
      )
  );
$$;
revoke all on function public.budget_workbook_read_access_v1(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.budget_workbook_read_access_v1(uuid,uuid) to service_role;
