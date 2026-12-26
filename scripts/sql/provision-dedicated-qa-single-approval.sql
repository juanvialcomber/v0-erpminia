-- Separately reviewed opt-in scope. This script creates no scope rows, requests,
-- or grants. Production approval policy/module list and cargo mappings stay unchanged.
begin;
create table public.role_matrix_qa_single_approval_scope (
  cargo_id uuid primary key references public.cargos(id)
    check (cargo_id='27500a27-2557-4952-8bdb-332732b18103'::uuid),
  organization_id uuid not null references public.organizations(id),
  parent_policy_id uuid not null references public.role_matrix_single_approval_policies(id),
  qa_profile_id uuid not null references public.profiles(id),
  approval_reference text not null check (length(btrim(approval_reference))>0),
  enabled boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.role_matrix_qa_single_approval_scope enable row level security;
revoke all on public.role_matrix_qa_single_approval_scope from public,anon,authenticated,service_role;
create function public.guard_qa_single_approval_scope()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare v_actor uuid;
begin
  if tg_op='DELETE' then raise exception 'QA scope history is immutable; disable instead'; end if;
  if tg_op='UPDATE' and (new.cargo_id,new.organization_id,new.parent_policy_id,new.qa_profile_id,new.approval_reference,new.created_at)
    is distinct from (old.cargo_id,old.organization_id,old.parent_policy_id,old.qa_profile_id,old.approval_reference,old.created_at)
    then raise exception 'QA scope is immutable except activation state'; end if;
  if tg_op='UPDATE' and not new.enabled then return new; end if;
  lock table public.profiles,public.user_roles in share row exclusive mode;
  select approver_profile_id into v_actor from public.role_matrix_single_approval_policies
    where id=new.parent_policy_id and organization_id=new.organization_id and enabled for share;
  if not found then raise exception 'designated parent approver unavailable'; end if;
  perform public.assert_single_role_matrix_approver(new.organization_id,v_actor);
  perform public.assert_single_role_matrix_cargo(new.cargo_id,new.organization_id,v_actor);
  if not exists(select 1 from public.profiles q where q.id=new.qa_profile_id and q.cargo_id=new.cargo_id
    and q.organization_id=new.organization_id and q.status='active' and q.role='viewer')
    then raise exception 'QA profile does not match scope'; end if;
  return new;
end $$;
revoke all on function public.guard_qa_single_approval_scope() from public,anon,authenticated,service_role;
create trigger guard_qa_single_approval_scope before insert or update or delete on public.role_matrix_qa_single_approval_scope
for each row execute function public.guard_qa_single_approval_scope();
-- Unscoped cargos retain the existing two-stage approval. Cross-tenant guards remain intact.
create or replace function public.guard_single_role_matrix_request()
returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
declare v_policy public.role_matrix_single_approval_policies%rowtype;
begin
  if tg_op='DELETE' then
    if old.single_approval_policy_id is not null then raise exception 'approval history is immutable'; end if;
    return old;
  end if;
  if exists(select 1 from public.role_matrix_single_approval_cargos s where s.cargo_id=new.cargo_id and s.organization_id is distinct from new.organization_id)
    then raise exception 'scoped cargo is owned by another organization'; end if;
  if tg_op='UPDATE' and exists(select 1 from public.role_matrix_single_approval_cargos s where s.cargo_id=old.cargo_id and s.organization_id is distinct from old.organization_id)
    then raise exception 'historic cross-tenant request cannot modify a scoped cargo'; end if;
  if exists(select 1 from public.role_matrix_qa_single_approval_scope s where s.cargo_id=new.cargo_id and s.organization_id is distinct from new.organization_id)
    then raise exception 'QA cargo is owned by another organization'; end if;
  if tg_op='INSERT' then
    if new.single_approval_policy_id is not null or new.single_approver_id is not null
      or new.single_decided_by is not null or new.single_decided_at is not null
      then raise exception 'approval policy is assigned by the server'; end if;
    if new.cargo_id='27500a27-2557-4952-8bdb-332732b18103'::uuid then
      -- Dedicated extension, never the production cargo/module cross-product.
      select p.* into v_policy from public.role_matrix_single_approval_policies p
        join public.role_matrix_qa_single_approval_scope s on s.parent_policy_id=p.id
        where p.organization_id=new.organization_id and p.enabled and s.enabled
          and s.organization_id=new.organization_id and s.cargo_id=new.cargo_id
          and new.requested_by=p.approver_profile_id and new.operation='upsert'
          and new.requested_access_level='LEC' and new.module_key in ('mant_operaciones','fin_compras')
          and exists(select 1 from public.profiles q where q.id=s.qa_profile_id
            and q.organization_id=s.organization_id and q.cargo_id=s.cargo_id and q.status='active' and q.role='viewer')
        for share of p,s;
    else
      select * into v_policy from public.role_matrix_single_approval_policies p
        where p.organization_id=new.organization_id and p.enabled and new.module_key=any(p.allowed_modules)
          and exists(select 1 from public.role_matrix_single_approval_cargos s
            where s.cargo_id=new.cargo_id and s.organization_id=new.organization_id)
        for share;
    end if;
    if found then
      if new.status<>'pending_area_manager' or new.area_manager_approved_by is not null or new.management_approved_by is not null
        then raise exception 'new request must await explicit approval'; end if;
      new.single_approval_policy_id:=v_policy.id;
      new.single_approver_id:=v_policy.approver_profile_id;
    end if;
    return new;
  end if;
  if (new.single_approval_policy_id,new.single_approver_id) is distinct from (old.single_approval_policy_id,old.single_approver_id)
    then raise exception 'approval policy is immutable'; end if;
  if old.single_approval_policy_id is null then
    if new.single_decided_by is not null or new.single_decided_at is not null then raise exception 'legacy request retains dual approval'; end if;
    return new;
  end if;
  if current_user<>pg_get_userbyid((select relowner from pg_class where oid='public.role_matrix_change_requests'::regclass))
    then raise exception 'single approval must use the decision RPC'; end if;
  if (new.organization_id,new.cargo_id,new.module_key,new.requested_access_level,new.operation,new.reason,new.requested_by,new.requested_at)
    is distinct from (old.organization_id,old.cargo_id,old.module_key,old.requested_access_level,old.operation,old.reason,old.requested_by,old.requested_at)
    or old.status<>'pending_area_manager' or new.status not in ('applied','rejected')
    or new.single_decided_by is distinct from old.single_approver_id or new.single_decided_at is null
    or new.area_manager_approved_by is not null or new.management_approved_by is not null
    or new.management_approval_bypassed_by is not null
    then raise exception 'single approval requires the designated approver and immutable request'; end if;
  return new;
end $$;
revoke all on function public.guard_single_role_matrix_request() from public,anon,authenticated,service_role;

create or replace function public.decide_single_role_matrix_change_as(
  p_actor_id uuid,p_organization_id uuid,p_request_id uuid,p_approve boolean,p_reason text default null
) returns text language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
  v_req public.role_matrix_change_requests%rowtype;
  v_policy public.role_matrix_single_approval_policies%rowtype;
  v_now timestamptz:=clock_timestamp();
  v_previous text;
  v_qa boolean:=false;
begin
  if p_approve is null then raise exception 'explicit decision required'; end if;
  -- Serialize scope checks with changes to profile/membership assignments.
  lock table public.profiles,public.user_roles in share row exclusive mode;
  select * into v_req from public.role_matrix_change_requests
    where id=p_request_id and organization_id=p_organization_id for update;
  if not found or v_req.single_approval_policy_id is null or v_req.status<>'pending_area_manager'
    then raise exception 'request not available for single approval'; end if;
  select * into v_policy from public.role_matrix_single_approval_policies
    where id=v_req.single_approval_policy_id and organization_id=p_organization_id and enabled for share;
  if not found or p_actor_id is distinct from v_policy.approver_profile_id
    or p_actor_id is distinct from v_req.single_approver_id
    then raise exception 'designated approval required'; end if;
  if v_req.cargo_id='27500a27-2557-4952-8bdb-332732b18103'::uuid then
    perform 1 from public.role_matrix_qa_single_approval_scope s
      join public.profiles q on q.id=s.qa_profile_id
      where s.parent_policy_id=v_policy.id and s.organization_id=p_organization_id
        and s.cargo_id=v_req.cargo_id and s.enabled
        and q.organization_id=s.organization_id and q.cargo_id=s.cargo_id and q.status='active' and q.role='viewer'
        and v_req.requested_by=p_actor_id and v_req.operation='upsert'
        and v_req.requested_access_level='LEC' and v_req.module_key in ('mant_operaciones','fin_compras')
      for share of s;
    if not found then raise exception 'QA single approval scope unavailable'; end if;
    v_qa:=true;
  elsif not(v_req.module_key=any(v_policy.allowed_modules)) then
    raise exception 'designated approval required';
  end if;
  perform public.assert_single_role_matrix_approver(p_organization_id,p_actor_id);
  if not p_approve then
    if nullif(btrim(p_reason),'') is null then raise exception 'rejection reason required'; end if;
    update public.role_matrix_change_requests set status='rejected',rejected_by=p_actor_id,rejected_at=v_now,
      rejection_reason=btrim(p_reason),single_decided_by=p_actor_id,single_decided_at=v_now,updated_at=v_now where id=v_req.id;
    return 'rejected';
  end if;
  if not v_qa and not exists(select 1 from public.role_matrix_single_approval_cargos s where s.cargo_id=v_req.cargo_id and s.organization_id=p_organization_id)
    then raise exception 'cargo scope revoked'; end if;
  perform public.assert_single_role_matrix_cargo(v_req.cargo_id,p_organization_id,p_actor_id);
  v_previous:=coalesce(current_setting('app.role_matrix_approved_change',true),'0');
  perform set_config('app.role_matrix_approved_change','1',true);
  if v_req.operation='delete' then
    delete from public.role_matrix where cargo_id=v_req.cargo_id and module_key=v_req.module_key;
  elsif v_req.operation='upsert' and v_req.requested_access_level in ('ED','LEC','SR') then
    insert into public.role_matrix(cargo_id,module_key,access_level)
    values(v_req.cargo_id,v_req.module_key,v_req.requested_access_level)
    on conflict(cargo_id,module_key) do update set access_level=excluded.access_level,updated_at=v_now;
  else raise exception 'invalid permission change'; end if;
  perform set_config('app.role_matrix_approved_change',v_previous,true);
  update public.role_matrix_change_requests set status='applied',single_decided_by=p_actor_id,single_decided_at=v_now,
    applied_at=v_now,updated_at=v_now where id=v_req.id;
  return 'applied';
end $$;
revoke all on function public.decide_single_role_matrix_change_as(uuid,uuid,uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.decide_single_role_matrix_change_as(uuid,uuid,uuid,boolean,text) to service_role;
commit;
