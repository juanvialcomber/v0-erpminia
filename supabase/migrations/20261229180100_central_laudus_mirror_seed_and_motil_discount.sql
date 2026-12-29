-- Parallel-run bridge: mirror Laudus Central (002) opening balances into MOTIL
-- once, then discount real MOTIL stock from verified MOTIL openings without
-- requiring per-delivery Laudus alignment. Laudus sync keeps running untouched.
-- This migration creates no opening, count, movement or stock balance by itself.

create or replace view public.bodega_central_laudus_mirror_candidates_v1
with (security_invoker = false) as
with base as (
  select
    st.organization_id,
    lp.canonical_product_id,
    min(lp.external_id) as product_external_id,
    count(distinct lp.external_id)::integer as laudus_external_ids_count,
    sum(st.stock)::numeric(20,6) as laudus_quantity,
    count(*)::integer as laudus_position_rows,
    max(st.source_date_to) as laudus_source_date_to,
    max(st.synced_at) as laudus_synced_at
  from integration.laudus_product_stock st
  join integration.laudus_products lp
    on lp.organization_id = st.organization_id
   and lp.external_id = st.product_external_id
  where st.warehouse_external_id = '002'
    and lp.canonical_product_id is not null
  group by st.organization_id, lp.canonical_product_id
)
select
  base.organization_id,
  base.canonical_product_id,
  base.product_external_id,
  p.product_code,
  p.name as product_name,
  p.unit as unit_of_measure,
  base.laudus_quantity,
  base.laudus_position_rows,
  base.laudus_external_ids_count,
  base.laudus_source_date_to,
  base.laudus_synced_at,
  (select count(*)::integer from public.warehouse_stock ws
    where ws.organization_id = base.organization_id and ws.warehouse_id = w.id
      and ws.canonical_product_id = base.canonical_product_id) as existing_warehouse_stock_rows,
  exists(
    select 1 from public.bodega_motil_movement_book_v1 b
    join public.warehouse_stock ws on ws.id = b.stock_id and ws.organization_id = b.organization_id
    where b.organization_id = base.organization_id and b.warehouse_id = w.id
      and b.canonical_product_id = base.canonical_product_id
      and b.movement_kind = 'opening' and b.posting_state = 'posted'
  ) as motil_opening_posted,
  case
    when exists(
      select 1 from public.bodega_motil_movement_book_v1 b
      where b.organization_id = base.organization_id and b.warehouse_id = w.id
        and b.canonical_product_id = base.canonical_product_id
        and b.movement_kind = 'opening' and b.posting_state = 'posted'
    ) or (select count(*) from public.warehouse_stock ws
      where ws.organization_id = base.organization_id and ws.warehouse_id = w.id
        and ws.canonical_product_id = base.canonical_product_id) > 0
      then 'already_opened_in_motil'
    when not (p.is_active is true and p.validation_status = 'valid'
      and nullif(btrim(p.product_code), '') is not null and nullif(btrim(p.unit), '') is not null)
      then 'invalid_product_or_unit'
    when base.laudus_external_ids_count > 1 then 'ambiguous_external_mapping'
    when base.laudus_quantity is null or base.laudus_quantity <= 0 then 'non_positive_laudus_quantity'
    else 'eligible'
  end as eligibility
from base
join public.warehouses w on w.organization_id = base.organization_id and w.code = '002'
join canonical.products p on p.organization_id = base.organization_id and p.id = base.canonical_product_id;

revoke all on public.bodega_central_laudus_mirror_candidates_v1 from public, anon, authenticated, service_role;
grant select on public.bodega_central_laudus_mirror_candidates_v1 to service_role;

create function public.motil_seed_central_opening_from_laudus_v1(
  p_org uuid, p_actor uuid, p_payload jsonb
) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,canonical,auth,pg_temp as $$
declare
  v_wh public.warehouses%rowtype;
  v_request uuid;
  v_mode text := coalesce(p_payload->>'mode','preview');
  v_product_ids uuid[] := '{}'::uuid[];
  v_has_products boolean;
  v_item_request uuid;
  v_auth_actor uuid;
  v_stock_id uuid;
  v_count_id uuid;
  v_movement_id uuid;
  v_book public.bodega_motil_movement_book_v1%rowtype;
  r record;
  v_opened integer := 0;
  v_skip_opened integer := 0;
  v_skip_invalid integer := 0;
  v_skip_mapping integer := 0;
  v_skip_nonpositive integer := 0;
  v_skip_existing_position integer := 0;
begin
  if v_mode not in ('preview','execute') then raise exception 'invalid_seed_mode'; end if;
  select * into v_wh from public.warehouses where organization_id=p_org and code='002' for update;
  if not found then raise exception 'central_warehouse_not_configured'; end if;

  if v_mode='preview' then
    if not exists(select 1 from public.profiles p where p.id=p_actor and p.organization_id=p_org and p.status='active') then
      raise exception 'not_authorized';
    end if;
    return (
      select jsonb_build_object(
        'mode','preview',
        'warehouseCode','002',
        'laudusWarehouseExternalId','002',
        'eligibleCount', count(*) filter (where eligibility='eligible'),
        'alreadyOpenedCount', count(*) filter (where eligibility='already_opened_in_motil'),
        'invalidProductCount', count(*) filter (where eligibility='invalid_product_or_unit'),
        'ambiguousMappingCount', count(*) filter (where eligibility='ambiguous_external_mapping'),
        'nonPositiveCount', count(*) filter (where eligibility='non_positive_laudus_quantity'),
        'fractionalEligibleCount', count(*) filter (where eligibility='eligible' and laudus_quantity<>trunc(laudus_quantity)),
        'maxLaudusSyncedAt', max(laudus_synced_at),
        'maxLaudusSourceDateTo', max(laudus_source_date_to) filter (where eligibility='eligible'),
        'sample', coalesce((select jsonb_agg(jsonb_build_object(
          'canonicalProductId', s.canonical_product_id, 'productCode', s.product_code,
          'unit', s.unit_of_measure, 'quantity', s.laudus_quantity
        )) from (select * from public.bodega_central_laudus_mirror_candidates_v1
                  where organization_id=p_org and eligibility='eligible'
                  order by product_code limit 8) s), '[]'::jsonb)
      ) from public.bodega_central_laudus_mirror_candidates_v1 where organization_id=p_org
    );
  end if;

  v_request := (p_payload->>'requestId')::uuid;
  if v_request is null then raise exception 'seed_request_id_required'; end if;
  if p_payload ? 'productIds' and p_payload->'productIds' is distinct from 'null'::jsonb then
    if jsonb_typeof(p_payload->'productIds') is distinct from 'array'
       or jsonb_array_length(p_payload->'productIds') > 20000 then raise exception 'invalid_product_ids'; end if;
    select coalesce(array_agg(value::uuid), '{}'::uuid[]) into v_product_ids
      from jsonb_array_elements_text(p_payload->'productIds');
  end if;
  v_has_products := cardinality(v_product_ids) > 0;
  if not v_has_products and p_payload->>'confirmAll' is distinct from 'true' then
    raise exception 'seed_scope_confirmation_required';
  end if;

  -- Same authority as Esteban's direct opening: counted_by=reviewed_by is valid
  -- under validate_bodega_motil_stock_count_review_v1 for this exact note.
  if not public.motil_bodega_can_confirm_own_opening_v1(p_org, v_wh.id, p_actor) then
    raise exception 'not_authorized';
  end if;
  select l.auth_user_id into v_auth_actor from public.auth_profile_identity_links l
    where l.profile_id=p_actor order by l.created_at desc limit 1;
  if v_auth_actor is null and exists(select 1 from auth.users where id=p_actor) then v_auth_actor:=p_actor; end if;

  perform pg_advisory_xact_lock(hashtextextended('central-laudus-mirror-seed:'||p_org::text,0));

  for r in
    select * from public.bodega_central_laudus_mirror_candidates_v1 c
    where c.organization_id=p_org
      and (not v_has_products or c.canonical_product_id = any(v_product_ids))
    order by c.canonical_product_id
  loop
    if r.eligibility = 'already_opened_in_motil' then v_skip_opened := v_skip_opened + 1; continue; end if;
    if r.eligibility = 'invalid_product_or_unit' then v_skip_invalid := v_skip_invalid + 1; continue; end if;
    if r.eligibility = 'ambiguous_external_mapping' then v_skip_mapping := v_skip_mapping + 1; continue; end if;
    if r.eligibility <> 'eligible' then v_skip_nonpositive := v_skip_nonpositive + 1; continue; end if;

    -- Re-check under the organization advisory lock: never touch an existing position.
    if exists(select 1 from public.warehouse_stock s
      where s.organization_id=p_org and s.warehouse_id=v_wh.id and s.canonical_product_id=r.canonical_product_id) then
      v_skip_existing_position := v_skip_existing_position + 1; continue;
    end if;

    v_item_request := gen_random_uuid();
    insert into public.warehouse_stock(organization_id,part_code,part_name,quantity_on_hand,quantity_reserved,reorder_level,reorder_quantity,unit_cost,canonical_product_id,warehouse_id,created_at,updated_at)
      values(p_org,r.product_code,r.product_name,0,0,0,0,null,r.canonical_product_id,v_wh.id,now(),now())
      returning id into v_stock_id;

    insert into public.bodega_motil_stock_counts_v1(
      organization_id,warehouse_id,canonical_product_id,product_code,product_name,unit_of_measure,
      counted_quantity,counted_by,note,evidence_reference,request_id
    ) values(
      p_org,v_wh.id,r.canonical_product_id,r.product_code,r.product_name,r.unit_of_measure,
      r.laudus_quantity,p_actor,
      'Apertura inicial espejo Laudus bodega 002 · lote '||v_request::text,
      left('laudus_stock:warehouse=002;source_date_to='||coalesce(r.laudus_source_date_to::text,'sin_fecha'),500),
      v_item_request
    ) returning id into v_count_id;

    insert into public.bodega_motil_stock_count_reviews_v1(
      organization_id,count_id,decision,reviewed_by,review_note
    ) values(
      p_org,v_count_id,'approved_for_opening',p_actor,
      'Confirmación directa de apertura · Jefatura Bodega Central'
    );

    update public.warehouse_stock set quantity_on_hand=r.laudus_quantity,updated_at=now() where id=v_stock_id;
    insert into public.warehouse_voucher_stock_activation(stock_id,count_id,activated_by)
      values(v_stock_id,v_count_id,p_actor);

    insert into public.stock_movements(
      organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,
      performed_by,reason,canonical_product_id,request_id,request_payload
    ) values(
      p_org,v_stock_id,'opening',r.laudus_quantity,'motil_opening_count',v_count_id,
      v_auth_actor,'Apertura inicial MOTIL espejo Laudus bodega 002 (lote '||v_request::text||')',r.canonical_product_id,v_item_request,
      jsonb_build_object('batchRequestId',v_request,'seedSource','laudus_warehouse_002','laudusExternalId',r.product_external_id,
        'laudusQuantity',r.laudus_quantity,'laudusSourceDateTo',r.laudus_source_date_to,'laudusSyncedAt',r.laudus_synced_at)
    ) returning id into v_movement_id;

    select * into v_book from public.bodega_motil_movement_book_v1 where stock_movement_id=v_movement_id;
    if v_book.id is null or v_book.movement_kind<>'opening' or v_book.posting_state<>'posted'
       or v_book.quantity_delta is distinct from r.laudus_quantity
       or v_book.balance_after is distinct from r.laudus_quantity then
      raise exception 'seed_book_balance_mismatch';
    end if;
    v_opened := v_opened + 1;
  end loop;

  return jsonb_build_object(
    'mode','execute','batchRequestId',v_request,'openedCount',v_opened,
    'skippedAlreadyOpened',v_skip_opened,'skippedInvalidProduct',v_skip_invalid,
    'skippedAmbiguousMapping',v_skip_mapping,'skippedNonPositive',v_skip_nonpositive,
    'skippedExistingPosition',v_skip_existing_position
  );
end;
$$;
revoke all on function public.motil_seed_central_opening_from_laudus_v1(uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.motil_seed_central_opening_from_laudus_v1(uuid,uuid,jsonb) to service_role;

-- Fase 2: an item with a verified MOTIL opening (approved count + activation +
-- clean posted book matching warehouse_stock and no newer pending delivery)
-- discounts warehouse_stock directly. Laudus reconciliation_state stays
-- recorded on queued rows for non-opened items, but no longer blocks MOTIL.
do $migration$
declare
  old_definition text;
  patched_definition text;
  start_anchor text := '    is_stock_reconciled := v_stock_id is not null';
  end_anchor text := '    if not is_stock_reconciled then';
  old_reason text := E'      elsif source_state <> ''aligned'' then\n        reconciliation_reason := ''laudus_motil_stock_mismatch'';\n      else\n        reconciliation_reason := ''physical_count_not_approved'';';
  new_reason text := E'      else\n        reconciliation_reason := ''motil_opening_or_book_unverified'';';
  start_at integer;
  finish_at integer;
  replacement text := $block$    is_stock_reconciled := v_stock_id is not null
      and exists(
        select 1
        from public.warehouse_voucher_stock_activation activation
        join public.bodega_motil_stock_counts_v1 c on c.id=activation.count_id and c.organization_id=p_org
        join public.bodega_motil_stock_count_reviews_v1 r on r.count_id=c.id and r.organization_id=p_org
        join public.bodega_motil_movement_book_v1 op on op.count_id=c.id and op.organization_id=p_org
          and op.stock_id=v_stock_id and op.movement_kind='opening' and op.posting_state='posted'
        where activation.stock_id=v_stock_id
          and c.warehouse_id=v.warehouse_id
          and c.canonical_product_id=ln.canonical_product_id
          and r.decision='approved_for_opening'
          and st.quantity_on_hand>=0 and coalesce(st.quantity_reserved,0) between 0 and st.quantity_on_hand
          and not exists(select 1 from public.warehouse_voucher_stock_reconciliation_queue q
            where q.organization_id=p_org and q.warehouse_id=v.warehouse_id
              and q.canonical_product_id=ln.canonical_product_id and q.status='pending' and q.created_at>=c.counted_at)
          and st.quantity_on_hand = (select sum(m.quantity_delta) from public.bodega_motil_movement_book_v1 m
            where m.organization_id=p_org and m.stock_id=v_stock_id
              and m.posting_state='posted' and m.book_sequence>=op.book_sequence
            having bool_and(m.unit_of_measure=ln.unit))
      );
$block$;
begin
  select pg_get_functiondef('public.warehouse_voucher_command_v1(uuid,uuid,text,jsonb)'::regprocedure)
  into old_definition;
  -- Compatible with 20261229180000_central_seed_and_motil_discount.sql (#734):
  -- if the MOTIL-first book-consistent gate is already installed, keep it.
  if position('motil_voucher_book_consistent_v1' in old_definition)>0 then
    return;
  end if;
  start_at := position(start_anchor in old_definition);
  finish_at := position(end_anchor in old_definition);
  if start_at=0 or finish_at<=start_at
     or position('and source_state=''aligned''' in old_definition)=0
     or position('insufficient_available' in old_definition)=0
     or position('stock_reconciliation_ack_required' in old_definition)=0
     or position(old_reason in old_definition)=0 then
    raise exception 'unexpected voucher stock contract; review migration before applying';
  end if;
  patched_definition := substr(old_definition,1,start_at-1) || replacement || substr(old_definition,finish_at);
  patched_definition := replace(patched_definition, old_reason, new_reason);
  if position('and source_state=''aligned''' in patched_definition)>0
     or position('op.movement_kind=''opening''' in patched_definition)=0
     or position('motil_opening_or_book_unverified' in patched_definition)=0
     or position('insufficient_available' in patched_definition)=0
     or position('stock_reconciliation_ack_required' in patched_definition)=0 then
    raise exception 'voucher MOTIL-first stock gate replacement failed validation';
  end if;
  execute patched_definition;
end;
$migration$;

notify pgrst, 'reload schema';
