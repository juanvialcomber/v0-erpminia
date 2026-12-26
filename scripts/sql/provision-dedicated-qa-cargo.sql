-- Review and execute once on the explicitly authorized MOTIL production database.
-- Creates one empty cargo. No operational role grants, user, credentials,
-- changes to existing cargos, or approvals are created by this script.
-- Two LEC permissions must be requested/approved through the existing flow.
begin;
lock table public.cargos in share row exclusive mode;

do $$
begin
  if exists (select 1 from public.cargos where id='27500a27-2557-4952-8bdb-332732b18103'
      or lower(name)=lower('QA MOTIL - SOLO LECTURA')) then
    raise exception 'MOTIL_QA_CARGO_ALREADY_EXISTS';
  end if;
end $$;

insert into public.cargos(id,name,display_order)
select '27500a27-2557-4952-8bdb-332732b18103','QA MOTIL - SOLO LECTURA',
       coalesce(max(display_order),0)+1
from public.cargos;

-- Existing role-matrix approval trigger stays intact. This additional ceiling
-- rejects edits and unrelated reads even if a mistaken request is approved.
create function public.guard_dedicated_motil_qa_matrix()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.cargo_id='27500a27-2557-4952-8bdb-332732b18103'::uuid and
    (new.access_level is distinct from 'SR' and
     (new.access_level is distinct from 'LEC' or
      coalesce(new.module_key,'') not in ('mant_operaciones','fin_compras'))) then
    raise exception 'MOTIL_QA_MODULE_SCOPE_DENIED';
  end if;
  return new;
end $$;
revoke all on function public.guard_dedicated_motil_qa_matrix() from public,anon,authenticated,service_role;
create trigger guard_dedicated_motil_qa_matrix before insert or update
on public.role_matrix for each row execute function public.guard_dedicated_motil_qa_matrix();

-- Cargos are global. Ensure the dedicated QA cargo cannot be assigned to
-- multiple profiles, moved across tenants while assigned, or receive admin role.
create unique index motil_dedicated_qa_single_profile
on public.profiles(cargo_id) where cargo_id='27500a27-2557-4952-8bdb-332732b18103'::uuid;

create function public.guard_dedicated_motil_qa_profile()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.cargo_id is distinct from '27500a27-2557-4952-8bdb-332732b18103'::uuid then
    return new;
  end if;
  if new.organization_id is null or new.role is distinct from 'viewer'
     or (tg_op='UPDATE' and old.cargo_id=new.cargo_id and old.organization_id is distinct from new.organization_id)
     or exists(select 1 from public.user_roles r where r.user_id=new.id
       and (r.organization_id is distinct from new.organization_id or r.role is distinct from 'viewer'))
  then raise exception 'MOTIL_QA_PROFILE_SCOPE_DENIED'; end if;
  return new;
end $$;
revoke all on function public.guard_dedicated_motil_qa_profile() from public,anon,authenticated,service_role;
create trigger guard_dedicated_motil_qa_profile before insert or update of cargo_id,organization_id,role
on public.profiles for each row execute function public.guard_dedicated_motil_qa_profile();

create function public.guard_dedicated_motil_qa_membership()
returns trigger language plpgsql security definer set search_path='' as $$
declare current_cargo uuid; current_org uuid;
begin
  select p.cargo_id,p.organization_id into current_cargo,current_org from public.profiles p where p.id=new.user_id for share;
  if current_cargo='27500a27-2557-4952-8bdb-332732b18103'::uuid and
     (new.organization_id is distinct from current_org or new.role is distinct from 'viewer')
  then raise exception 'MOTIL_QA_MEMBERSHIP_SCOPE_DENIED'; end if;
  return new;
end $$;
revoke all on function public.guard_dedicated_motil_qa_membership() from public,anon,authenticated,service_role;
create trigger guard_dedicated_motil_qa_membership before insert or update of user_id,organization_id,role
on public.user_roles for each row execute function public.guard_dedicated_motil_qa_membership();
commit;
