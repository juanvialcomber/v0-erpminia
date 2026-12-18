-- A service-only OC can enter the pilot after a human declaration by Compras.
-- No orders, documents, payments, receipts or stock rows are changed on apply.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('motil-service-actas','motil-service-actas',false,4194304,array['application/pdf']);
create policy motil_service_actas_server_only on storage.objects as restrictive for all to anon,authenticated
  using (bucket_id <> 'motil-service-actas') with check (bucket_id <> 'motil-service-actas');

create table public.motil_service_pilot_v1 (
  organization_id uuid primary key references public.organizations(id),
  order_id uuid not null unique references public.procurement_operational_orders(id),
  receiver_id uuid not null references public.profiles(id),
  enrolled_by uuid not null references public.profiles(id),
  enrolled_at timestamptz not null default now()
);
create table public.motil_service_conformity_v1 (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  order_id uuid not null references public.motil_service_pilot_v1(order_id),
  actor_id uuid not null references public.profiles(id),
  request_id uuid not null,
  previous_id uuid references public.motil_service_conformity_v1(id),
  sequence bigint generated always as identity,
  outcome text not null check (outcome in ('accepted','partial','observed')),
  reviewed_on date not null,
  detail text not null check (length(detail) between 8 and 600),
  contractual boolean not null check (not contractual or outcome='observed'),
  object_path text not null unique,
  created_at timestamptz not null default now(),
  unique(organization_id,order_id,request_id)
);
create index motil_service_conformity_latest_v1 on public.motil_service_conformity_v1(organization_id,order_id,sequence desc);
alter table public.motil_service_pilot_v1 enable row level security;
alter table public.motil_service_conformity_v1 enable row level security;
revoke all on public.motil_service_pilot_v1, public.motil_service_conformity_v1 from public,anon,authenticated,service_role;
grant select on public.motil_service_pilot_v1, public.motil_service_conformity_v1 to service_role;

create function public.motil_enroll_service_order_v1(p_org uuid,p_actor uuid,p_order_number text,p_service_only boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_order uuid;
  v_receiver uuid;
  v_case public.motil_service_pilot_v1%rowtype;
begin
  if p_service_only is distinct from true or p_order_number is null or p_order_number !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$'
    then raise exception 'service_declaration_required' using errcode='22023'; end if;
  if not exists(select 1 from public.profiles p where p.id=p_actor and p.organization_id=p_org and p.status='active'
    and (p.role in ('admin','superadmin','super_admin') or exists(select 1 from public.role_matrix m
          where m.cargo_id=p.cargo_id and m.module_key='fin_compras' and m.access_level='ED')))
    then raise exception 'service_enrollment_forbidden' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('motil-service:'||p_org::text,0));
  select o.id,i.requested_by into strict v_order,v_receiver
    from public.procurement_operational_orders o
    join public.procurement_intake_requests i on i.id=o.intake_request_id and i.organization_id=o.organization_id
    where o.organization_id=p_org and o.order_number=p_order_number and o.status='issued' and i.evidence_scope='operational'
      and i.source_supply_need_id is null and i.source_type<>'work_order_shortage'
    for no key update of o;
  select * into v_case from public.motil_service_pilot_v1 where organization_id=p_org;
  if found then
    if v_case.order_id=v_order then return v_case.order_id; end if;
    raise exception 'service_pilot_already_selected' using errcode='23505';
  end if;
  if not exists(select 1 from public.profiles p where p.id=v_receiver and p.organization_id=p_org and p.status='active')
    or not exists(select 1 from public.procurement_operational_order_lines l where l.organization_id=p_org and l.order_id=v_order)
    or exists(select 1 from public.procurement_operational_receipts r where r.organization_id=p_org and r.order_id=v_order)
    or exists(select 1 from public.procurement_operational_order_lines l where l.organization_id=p_org and l.order_id=v_order
                and coalesce(l.quantity_received,0)<>0)
    or exists(select 1 from public.procurement_supplier_invoices i where i.organization_id=p_org and i.order_id=v_order and i.status='approved')
    then raise exception 'service_order_ineligible' using errcode='22023'; end if;
  insert into public.motil_service_pilot_v1(organization_id,order_id,receiver_id,enrolled_by)
    values(p_org,v_order,v_receiver,p_actor);
  return v_order;
exception when no_data_found or too_many_rows then
  raise exception 'service_order_not_unique_or_operational' using errcode='22023';
end;
$$;
revoke all on function public.motil_enroll_service_order_v1(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.motil_enroll_service_order_v1(uuid,uuid,text,boolean) to service_role;

create function public.motil_record_service_conformity_v1(
  p_org uuid,p_actor uuid,p_order uuid,p_request uuid,p_previous uuid,p_outcome text,p_reviewed_on date,
  p_detail text,p_contractual boolean,p_object_path text,p_confirmed boolean
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_current uuid;
  v_result uuid;
  v_issued date;
  v_detail text := btrim(p_detail);
  v_prefix text := p_org::text||'/'||p_order::text||'/'||p_actor::text||'/'||p_request::text||'-';
  v_existing public.motil_service_conformity_v1%rowtype;
begin
  select (o.issued_at at time zone 'America/Santiago')::date into v_issued
    from public.motil_service_pilot_v1 c
    join public.procurement_operational_orders o on o.id=c.order_id and o.organization_id=c.organization_id
    join public.procurement_intake_requests i on i.id=o.intake_request_id and i.organization_id=c.organization_id
      and i.evidence_scope='operational' and i.requested_by=c.receiver_id
      and i.source_supply_need_id is null and i.source_type<>'work_order_shortage'
    join public.profiles p on p.id=c.receiver_id and p.organization_id=c.organization_id and p.status='active'
    where c.organization_id=p_org and c.order_id=p_order and c.receiver_id=p_actor and o.status='issued'
    for no key update of o;
  if not found then raise exception 'service_receiver_forbidden' using errcode='42501'; end if;
  if p_confirmed is distinct from true or p_request is null or p_contractual is null or p_outcome is null
    or p_outcome not in ('accepted','partial','observed') or (p_contractual and p_outcome<>'observed')
    or p_reviewed_on is null or v_issued is null or p_reviewed_on<v_issued
    or p_reviewed_on>(now() at time zone 'America/Santiago')::date or v_detail is null
    or length(v_detail) not between 8 and 600 or v_detail ~ '[[:cntrl:]]'
    or p_object_path is null or left(p_object_path,length(v_prefix))<>v_prefix
    or substring(p_object_path from length(v_prefix)+1) !~ '^[0-9a-f]{64}[.]pdf$'
    then raise exception 'service_conformity_invalid' using errcode='22023'; end if;
  select * into v_existing from public.motil_service_conformity_v1
    where organization_id=p_org and order_id=p_order and request_id=p_request;
  if found then
    if (v_existing.actor_id,v_existing.previous_id,v_existing.outcome,v_existing.reviewed_on,v_existing.detail,v_existing.contractual,v_existing.object_path)
      is distinct from (p_actor,p_previous,p_outcome,p_reviewed_on,v_detail,p_contractual,p_object_path)
      then raise exception 'service_request_conflict' using errcode='23505'; end if;
    return v_existing.id;
  end if;
  select id into v_current from public.motil_service_conformity_v1
    where organization_id=p_org and order_id=p_order order by sequence desc limit 1;
  if v_current is distinct from p_previous then raise exception 'service_version_conflict' using errcode='23505'; end if;
  if not exists(select 1 from storage.objects s where s.bucket_id='motil-service-actas' and s.name=p_object_path)
    then raise exception 'service_evidence_missing' using errcode='22023'; end if;
  insert into public.motil_service_conformity_v1
    (organization_id,order_id,actor_id,request_id,previous_id,outcome,reviewed_on,detail,contractual,object_path)
    values(p_org,p_order,p_actor,p_request,p_previous,p_outcome,p_reviewed_on,v_detail,p_contractual,p_object_path) returning id into v_result;
  return v_result;
end;
$$;
revoke all on function public.motil_record_service_conformity_v1(uuid,uuid,uuid,uuid,uuid,text,date,text,boolean,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.motil_record_service_conformity_v1(uuid,uuid,uuid,uuid,uuid,text,date,text,boolean,text,boolean) to service_role;

-- The pilot documents acceptance. It cannot post an inventory receipt or use
-- the material-invoice approval mechanism while this pilot is in scope.
create function public.motil_service_guard_material_flow_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.procurement_operational_orders o
    where o.id=new.order_id and o.organization_id=new.organization_id for no key update;
  if exists(select 1 from public.motil_service_pilot_v1 c where c.organization_id=new.organization_id and c.order_id=new.order_id) then
    raise exception 'service_pilot_requires_separate_flow' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function public.motil_service_guard_material_flow_v1() from public,anon,authenticated,service_role;
create trigger motil_service_guard_receipt_v1 before insert on public.procurement_operational_receipts
  for each row execute function public.motil_service_guard_material_flow_v1();
create trigger motil_service_guard_invoice_v1 before insert or update of status,order_id,organization_id on public.procurement_supplier_invoices
  for each row when (new.status='approved') execute function public.motil_service_guard_material_flow_v1();

notify pgrst, 'reload schema';
