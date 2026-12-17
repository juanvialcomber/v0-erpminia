-- La Patagua / Bodega Central: allow the existing warehouse head, Esteban,
-- to publish initial stock from his own physical count, without independent approval.
-- Stock adjustments still require independent review. No records are modified on apply.
create or replace function public.motil_bodega_can_confirm_own_opening_v1(
  p_organization_id uuid, p_warehouse_id uuid, p_actor_profile_id uuid
) returns boolean language sql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
  select coalesce(
    p_organization_id='2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee'::uuid
    and p_actor_profile_id='a4616733-3bd1-45dc-8dfd-b483c22fcce1'::uuid
    and exists(
      select 1 from public.profiles p
      join public.cargos c on c.id=p.cargo_id
      join public.bodega_stock_verifier_assignments a
        on a.profile_id=p.id and a.organization_id=p.organization_id
      join public.warehouses w
        on w.id=a.warehouse_id and w.organization_id=a.organization_id
      where p.id=p_actor_profile_id and p.organization_id=p_organization_id
        and p.status='active' and c.name='JEFE BODEGA'
        and w.id=p_warehouse_id and w.code='002'
        and a.is_active and (a.expires_at is null or a.expires_at>now())
    ), false);
$$;
revoke all on function public.motil_bodega_can_confirm_own_opening_v1(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.motil_bodega_can_confirm_own_opening_v1(uuid,uuid,uuid) to service_role;

create or replace function public.validate_bodega_motil_stock_count_review_v1()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count public.bodega_motil_stock_counts_v1%rowtype;
begin
  select * into v_count
  from public.bodega_motil_stock_counts_v1 c
  where c.id = new.count_id
    and c.organization_id = new.organization_id;

  if not found then
    raise exception 'Conteo MOTIL no encontrado en la organización';
  end if;

  if v_count.counted_by = new.reviewed_by
    and not (
      new.decision='approved_for_opening'
      and new.review_note is not distinct from 'Confirmación directa de apertura · Jefatura Bodega Central'
      and public.motil_bodega_can_confirm_own_opening_v1(new.organization_id,v_count.warehouse_id,new.reviewed_by)
    ) then
    raise exception 'Una segunda persona asignada debe revisar el conteo';
  end if;

  if not exists (
    select 1 from public.bodega_stock_verifier_assignments a
    where a.organization_id = new.organization_id
      and a.warehouse_id = v_count.warehouse_id
      and a.profile_id = new.reviewed_by
      and a.is_active is true
      and (a.expires_at is null or a.expires_at > now())
  ) then
    raise exception 'El revisor no tiene asignación vigente para esta bodega';
  end if;

  return new;
end;
$$;

create or replace function public.motil_bodega_movement_command_v1(
  p_organization_id uuid,p_actor_profile_id uuid,p_action text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,canonical,auth as $$
declare
  v_warehouse public.warehouses%rowtype;
  v_product canonical.products%rowtype;
  v_count public.bodega_motil_stock_counts_v1%rowtype;
  v_review public.bodega_motil_stock_count_reviews_v1%rowtype;
  v_stock public.warehouse_stock%rowtype;
  v_stock_id uuid;
  v_auth_actor uuid;
  v_request uuid;
  v_payload jsonb;
  v_quantity numeric(20,6);
  v_delta numeric(20,6);
  v_movement_id uuid;
  v_result public.bodega_motil_movement_book_v1%rowtype;
  v_count_rows integer;
  v_confirm_own boolean := false;
begin
  if p_action not in ('opening','receipt','adjustment') then raise exception 'invalid_action'; end if;
  if p_organization_id is null or p_actor_profile_id is null then raise exception 'not_authorized'; end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'invalid_payload'; end if;
  v_request := (p_payload->>'requestId')::uuid;
  if v_request is null then raise exception 'request_id_required'; end if;
  v_payload := p_payload;
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||p_actor_profile_id::text||v_request::text,0));
  select * into v_result from public.bodega_motil_movement_book_v1
    where organization_id=p_organization_id and request_id=v_request;
  if found then
    if v_result.actor_profile_id is distinct from p_actor_profile_id then raise exception 'not_authorized'; end if;
    if v_result.request_payload is distinct from v_payload then raise exception 'idempotency_conflict'; end if;
    return to_jsonb(v_result);
  end if;
  if not exists(select 1 from public.profiles where id=p_actor_profile_id and organization_id=p_organization_id and status='active') then
    raise exception 'not_authorized';
  end if;
  select * into v_warehouse from public.warehouses
    where organization_id=p_organization_id and code='002' for update;
  if not found then raise exception 'central_warehouse_not_configured'; end if;
  if not exists(select 1 from public.bodega_stock_verifier_assignments a
    where a.organization_id=p_organization_id and a.warehouse_id=v_warehouse.id
      and a.profile_id=p_actor_profile_id and a.is_active and (a.expires_at is null or a.expires_at>now())) then
    raise exception 'not_authorized';
  end if;

  if p_action='opening' or p_action='adjustment' then
    select * into v_count from public.bodega_motil_stock_counts_v1
      where organization_id=p_organization_id and id=(p_payload->>'countId')::uuid
        and warehouse_id=v_warehouse.id for update;
    if not found then raise exception 'count_not_found'; end if;
    select * into v_review from public.bodega_motil_stock_count_reviews_v1
      where organization_id=p_organization_id and count_id=v_count.id;
    if p_action='opening' and not found
      and p_payload->'confirmOwnOpening'='true'::jsonb
      and v_count.counted_by=p_actor_profile_id
      and public.motil_bodega_can_confirm_own_opening_v1(p_organization_id,v_warehouse.id,p_actor_profile_id) then
      if exists(select 1 from public.bodega_motil_stock_counts_v1 recent
        where recent.organization_id=p_organization_id and recent.warehouse_id=v_warehouse.id
          and recent.canonical_product_id=v_count.canonical_product_id
          and (recent.counted_at,recent.id)>(v_count.counted_at,v_count.id)) then
        raise exception 'latest_count_required';
      end if;
      v_confirm_own := true;
    elsif v_review.decision is distinct from 'approved_for_opening'
      or v_count.counted_by=v_review.reviewed_by then
      raise exception 'count_not_approved_by_independent_people';
    end if;
    if p_action='adjustment' and exists(select 1 from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id
        and s.canonical_product_id=v_count.canonical_product_id and a.count_id=v_count.id) then
      raise exception 'adjustment_requires_new_count';
    end if;
    select * into v_product from canonical.products
      where id=v_count.canonical_product_id and organization_id=p_organization_id
        and is_active and validation_status='valid' and product_code=v_count.product_code and unit=v_count.unit_of_measure;
  else
    select * into v_product from canonical.products
      where id=(p_payload->>'canonicalProductId')::uuid and organization_id=p_organization_id
        and is_active and validation_status='valid';
  end if;
  if not found or v_product.id is null then raise exception 'invalid_product'; end if;

  if p_action='opening' then
    if exists(select 1 from public.bodega_motil_movement_book_v1 where organization_id=p_organization_id and count_id=v_count.id and movement_kind='opening') then
      raise exception 'opening_already_posted';
    end if;
    select count(*),(array_agg(id order by id))[1] into v_count_rows,v_stock_id from public.warehouse_stock
      where organization_id=p_organization_id and warehouse_id=v_warehouse.id and canonical_product_id=v_product.id;
    if v_count_rows>1 then raise exception 'ambiguous_stock'; end if;
    if not exists(select 1 from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id and s.canonical_product_id=v_product.id)
      and (select count(distinct s.canonical_product_id)
      from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id) >= 15 then
      raise exception 'pilot_material_limit_reached';
    end if;
  end if;

  if p_action<>'opening' then
    if coalesce(p_payload->>'quantity','') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,6})?$' then raise exception 'invalid_quantity'; end if;
    v_quantity := (p_payload->>'quantity')::numeric;
    if v_quantity<=0 then raise exception 'invalid_quantity'; end if;
  end if;

  if p_action in ('receipt','adjustment') then
    if length(btrim(coalesce(p_payload->>'reason',''))) not between 8 and 500 then raise exception 'reason_required'; end if;
    if p_action='receipt' and length(btrim(coalesce(p_payload->>'reference',''))) not between 3 and 120 then raise exception 'reference_required'; end if;
  end if;

  if p_action='opening' then
    if v_stock_id is null then
      insert into public.warehouse_stock(organization_id,part_code,part_name,quantity_on_hand,quantity_reserved,reorder_level,reorder_quantity,unit_cost,canonical_product_id,warehouse_id,created_at,updated_at)
      values(p_organization_id,v_product.product_code,v_product.name,0,0,coalesce(v_product.minimum_stock,0),0,null,v_product.id,v_warehouse.id,now(),now())
      returning id into v_stock_id;
    end if;
    select * into v_stock from public.warehouse_stock where id=v_stock_id and organization_id=p_organization_id for update;
    if v_stock.quantity_on_hand is distinct from 0 or coalesce(v_stock.quantity_reserved,0)<>0
      or exists(select 1 from public.stock_movements where stock_id=v_stock.id)
      or exists(select 1 from public.bodega_motil_movement_book_v1 where stock_id=v_stock.id) then
      raise exception 'opening_requires_new_zero_position';
    end if;
    if v_confirm_own then
      insert into public.bodega_motil_stock_count_reviews_v1(
        organization_id,count_id,decision,reviewed_by,review_note
      ) values(
        p_organization_id,v_count.id,'approved_for_opening',p_actor_profile_id,
        'Confirmación directa de apertura · Jefatura Bodega Central'
      );
    end if;
    update public.warehouse_stock set quantity_on_hand=v_count.counted_quantity,updated_at=now() where id=v_stock.id;
    insert into public.warehouse_voucher_stock_activation(stock_id,count_id,activated_by)
      values(v_stock.id,v_count.id,p_actor_profile_id);
    select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l
      where l.profile_id=p_actor_profile_id order by l.created_at desc limit 1;
    if v_auth_actor is null and exists(select 1 from auth.users where id=p_actor_profile_id) then v_auth_actor:=p_actor_profile_id; end if;
    if v_count.counted_quantity>0 then
      insert into public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,canonical_product_id,request_id,request_payload)
      values(p_organization_id,v_stock.id,'opening',v_count.counted_quantity,'motil_opening_count',v_count.id,v_auth_actor,'Apertura MOTIL desde conteo aprobado',v_product.id,v_request,v_payload)
      returning id into v_movement_id;
      select * into v_result from public.bodega_motil_movement_book_v1 where stock_movement_id=v_movement_id;
    else
      insert into public.bodega_motil_movement_book_v1(organization_id,warehouse_id,stock_id,canonical_product_id,product_code,product_name,unit_of_measure,movement_kind,posting_state,physical_quantity,quantity_delta,balance_after,count_id,reference_doc,reference_id,reason,actor_profile_id,actor_auth_user_id,request_id,request_payload)
      values(p_organization_id,v_warehouse.id,v_stock.id,v_product.id,v_product.product_code,v_product.name,v_product.unit,'opening','posted',0,0,0,v_count.id,'motil_opening_count',v_count.id,'Apertura MOTIL desde conteo aprobado',p_actor_profile_id,v_auth_actor,v_request,v_payload)
      returning * into v_result;
    end if;
  else
    select count(*),(array_agg(id order by id))[1] into v_count_rows,v_stock_id from public.warehouse_stock
      where organization_id=p_organization_id and warehouse_id=v_warehouse.id and canonical_product_id=v_product.id;
    if v_count_rows<>1 then raise exception 'stock_not_found_or_ambiguous'; end if;
    select * into v_stock from public.warehouse_stock where id=v_stock_id and organization_id=p_organization_id for update;
    if not exists(select 1 from public.warehouse_voucher_stock_activation a where a.stock_id=v_stock.id) then raise exception 'material_not_in_pilot'; end if;
    if v_stock.quantity_on_hand is null or v_stock.quantity_reserved is null then raise exception 'stock_balance_unverified'; end if;
    if p_action='adjustment' then
      if not exists(select 1 from public.warehouse_voucher_stock_activation a
        join public.bodega_motil_stock_counts_v1 opening_count on opening_count.id=a.count_id
        where a.stock_id=v_stock.id and v_count.canonical_product_id=v_stock.canonical_product_id
          and v_count.counted_at>opening_count.counted_at) then raise exception 'adjustment_requires_new_count'; end if;
      v_delta:=v_count.counted_quantity-v_stock.quantity_on_hand;
      if v_delta=0 then raise exception 'no_adjustment_required'; end if;
      if v_stock.quantity_on_hand+v_delta<coalesce(v_stock.quantity_reserved,0) then raise exception 'adjustment_below_reserved_stock'; end if;
      update public.warehouse_stock set quantity_on_hand=quantity_on_hand+v_delta,updated_at=now() where id=v_stock.id;
      select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l where l.profile_id=p_actor_profile_id order by l.created_at desc limit 1;
      if v_auth_actor is null and exists(select 1 from auth.users where id=p_actor_profile_id) then v_auth_actor:=p_actor_profile_id; end if;
      insert into public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,canonical_product_id,request_id,request_payload)
      values(p_organization_id,v_stock.id,case when v_delta>0 then 'adjustment_in' else 'adjustment_out' end,abs(v_delta),'motil_count_adjustment',v_count.id,v_auth_actor,btrim(p_payload->>'reason'),v_product.id,v_request,v_payload)
      returning id into v_movement_id;
    else
      update public.warehouse_stock set quantity_on_hand=quantity_on_hand+v_quantity,updated_at=now() where id=v_stock.id;
      select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l where l.profile_id=p_actor_profile_id order by l.created_at desc limit 1;
      if v_auth_actor is null and exists(select 1 from auth.users where id=p_actor_profile_id) then v_auth_actor:=p_actor_profile_id; end if;
      insert into public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,canonical_product_id,request_id,request_payload)
      values(p_organization_id,v_stock.id,'receipt',v_quantity,'motil_manual_receipt',null,v_auth_actor,btrim(p_payload->>'reason')||' · '||btrim(p_payload->>'reference'),v_product.id,v_request,v_payload)
      returning id into v_movement_id;
    end if;
    select * into v_result from public.bodega_motil_movement_book_v1 where stock_movement_id=v_movement_id;
  end if;
  if v_result.id is null then raise exception 'movement_book_write_failed'; end if;
  return to_jsonb(v_result);
end;
$$;
revoke all on function public.motil_bodega_movement_command_v1(uuid,uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.motil_bodega_movement_command_v1(uuid,uuid,text,jsonb) to service_role;
comment on table public.bodega_motil_stock_count_reviews_v1 is
  'Independent count review or recorded Central warehouse head confirmation for first opening. Adjustment requires independent review.';
notify pgrst, 'reload schema';
