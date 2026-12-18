-- First two human handoff checkpoints. No updates to vouchers, OT, invoices,
-- payments, documents or the Gantt. A reference is not a verified document.
create table public.os_handoff_constancias_v1 (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  case_key text not null check (case_key in ('com02','servicio')),
  actor_profile_id uuid not null references public.profiles(id),
  request_id uuid not null,
  voucher_id uuid references public.warehouse_consumption_vouchers(id),
  work_order_id uuid references public.maintenance_work_orders(id),
  reference_label text not null check (length(btrim(reference_label)) between 3 and 180),
  created_at timestamptz not null default now(),
  check ((case_key='com02' and voucher_id is not null and work_order_id is not null)
      or (case_key='servicio' and voucher_id is null and work_order_id is null)),
  unique (organization_id,actor_profile_id,request_id)
);
create index os_handoff_constancias_v1_latest
  on public.os_handoff_constancias_v1 (organization_id,case_key,created_at desc,id desc);
alter table public.os_handoff_constancias_v1 enable row level security;
revoke all on public.os_handoff_constancias_v1 from public,anon,authenticated,service_role;
grant select,insert on public.os_handoff_constancias_v1 to service_role;

create function public.motil_record_handoff_constancia_v1(
  p_org uuid,p_actor uuid,p_case text,p_request uuid,p_folio bigint,p_ref text,p_confirmed boolean
) returns uuid language plpgsql security invoker set search_path='' as $$
declare
  v_cargo uuid;
  v_cargo_name text;
  v_voucher uuid;
  v_ot uuid;
  v_label text;
  v_count bigint;
  v_id uuid;
  v_previous public.os_handoff_constancias_v1%rowtype;
begin
  if p_org is distinct from '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee'::uuid then
    raise exception 'organization_scope' using errcode='42501';
  end if;
  if p_confirmed is distinct from true or p_request is null or p_case is null or p_case not in ('com02','servicio') then
    raise exception 'invalid_confirmation' using errcode='22023';
  end if;
  select p.cargo_id,c.name into v_cargo,v_cargo_name
    from public.profiles p join public.cargos c on c.id=p.cargo_id
    where p.id=p_actor and p.organization_id=p_org and p.status='active';
  if not found then raise exception 'actor_scope' using errcode='42501'; end if;

  if p_case='com02' then
    if p_ref is not null or p_folio is null or p_folio<=0 then raise exception 'invalid_folio' using errcode='22023'; end if;
    if not exists (select 1 from public.role_matrix m where m.cargo_id=v_cargo and m.module_key='bodega_inventario' and m.access_level='ED')
      or not exists (
        select 1 from public.warehouse_voucher_access a
        join public.warehouse_voucher_settings s on s.organization_id=a.organization_id and s.enabled
        where a.organization_id=p_org and a.profile_id=p_actor and a.expires_at>now() and (a.can_approve or a.can_deliver)
      ) then raise exception 'warehouse_scope' using errcode='42501'; end if;

    select count(*) into v_count from public.warehouse_consumption_vouchers v where v.organization_id=p_org and v.folio=p_folio;
    if v_count<>1 then raise exception 'voucher_not_unique' using errcode='22023'; end if;
    select v.id,w.id into v_voucher,v_ot from public.warehouse_consumption_vouchers v
      join public.warehouses b on b.id=v.warehouse_id and b.organization_id=p_org and b.code='002'
      join public.maintenance_work_orders w on w.id=v.work_order_id and w.organization_id=p_org
      where v.organization_id=p_org and v.folio=p_folio and v.status in ('pending','approved','delivered')
        and w.status in ('open','assigned','pending','planned','in_progress') and w.created_by is not null
        and coalesce(v.reason,'') !~* '\m(PRUEBA[[:space:]]+MOTIL|UAT)\M'
        and coalesce(v.decision_reason,'') !~* '\m(PRUEBA[[:space:]]+MOTIL|UAT)\M'
        and exists(select 1 from public.warehouse_consumption_voucher_lines l where l.voucher_id=v.id);
    if not found then raise exception 'voucher_not_eligible' using errcode='22023'; end if;
    v_label:='Vale VC-'||p_folio::text;
  else
    -- This case-specific note is allowed for the Engineering lead with read access.
    -- It does not edit the project, invoice, or approval matrix.
    if v_cargo_name is distinct from 'JEFE INGENIERIA Y PROYECTOS'
      or not exists(select 1 from public.role_matrix m where m.cargo_id=v_cargo and m.module_key='prod_topografia' and m.access_level in ('ED','LEC'))
      then raise exception 'engineering_scope' using errcode='42501'; end if;
    v_label:=btrim(coalesce(p_ref,''));
    if p_folio is not null or length(v_label) not between 3 and 180
      or v_label ~ '[[:cntrl:]]' or v_label ~* 'https?://'
      then raise exception 'invalid_reference' using errcode='22023'; end if;
    if not exists(
      select 1 from integration.laudus_purchase_invoices i
      where i.organization_id=p_org and i.external_id='49312' and i.doc_number::text='55' and i.supplier_external_id::text='2006'
    ) or not exists(
      select 1 from public.motil_laudus_order_trace_service_v1 t where t.organization_id=p_org
      and t.invoice_external_id='49312' and t.purchase_order_external_id='29503' and t.resolution_status='exact_purchase_order'
    ) then raise exception 'rpr_source_unverified' using errcode='22023'; end if;
  end if;

  insert into public.os_handoff_constancias_v1 (organization_id,case_key,actor_profile_id,request_id,voucher_id,work_order_id,reference_label)
  values(p_org,p_case,p_actor,p_request,v_voucher,v_ot,v_label)
  on conflict (organization_id,actor_profile_id,request_id) do nothing returning id into v_id;
  if v_id is not null then return v_id; end if;
  select * into v_previous from public.os_handoff_constancias_v1
    where organization_id=p_org and actor_profile_id=p_actor and request_id=p_request;
  if not found or v_previous.case_key<>p_case or v_previous.reference_label<>v_label
    or v_previous.voucher_id is distinct from v_voucher or v_previous.work_order_id is distinct from v_ot
    then raise exception 'request_conflict' using errcode='23505';
  end if;
  return v_previous.id;
end $$;
revoke all on function public.motil_record_handoff_constancia_v1(uuid,uuid,text,uuid,bigint,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.motil_record_handoff_constancia_v1(uuid,uuid,text,uuid,bigint,text,boolean) to service_role;
