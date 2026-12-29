-- MOTIL-first Central (002) stock transition while Laudus keeps syncing in parallel:
-- 1) Auditable batch seed of Central 002 opening stock from the current fresh Laudus
--    canonicalization snapshot, reusing the official movement command (Esteban's
--    direct Jefatura confirmation, immutable counts, movement book and activation).
-- 2) Remove the 15-material pilot cap so full Central stock can be opened in MOTIL.
-- 3) Voucher delivery discounts warehouse_stock from MOTIL's own verified opening
--    and movement-book consistency, without requiring Laudus 'aligned' per delivery.
--    Activated MOTIL items whose book diverges fail closed (motil_book_out_of_sync)
--    instead of silently delivering without discounting. Non-opened items keep the
--    existing explicit unreconciled-queue acknowledgement path.
-- Applying this migration seeds nothing by itself.

create table if not exists public.motil_central_seed_batches_v1 (
  organization_id uuid not null references public.organizations(id),
  request_id uuid not null,
  actor_profile_id uuid not null references public.profiles(id),
  max_items integer not null,
  product_ids uuid[],
  summary jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, request_id)
);
alter table public.motil_central_seed_batches_v1 enable row level security;
revoke all on public.motil_central_seed_batches_v1 from public, anon, authenticated, service_role;
grant select on public.motil_central_seed_batches_v1 to service_role;

-- Book consistency predicate for one MOTIL stock position in Central (002):
-- unique warehouse_stock row for (org, warehouse, product), non-negative and
-- coherent reserved balance, at least one posted opening in the movement book,
-- and current balance equal to the sum of posted book quantity_delta.
create or replace function public.motil_voucher_book_consistent_v1(
  p_org uuid, p_warehouse uuid, p_product uuid, p_stock uuid
) returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(
    (select count(*) from public.warehouse_stock s
      where s.id = p_stock and s.organization_id = p_org and s.warehouse_id = p_warehouse
        and s.canonical_product_id = p_product and s.quantity_on_hand is not null
        and s.quantity_reserved is not null and s.quantity_on_hand >= 0
        and s.quantity_reserved >= 0 and s.quantity_reserved <= s.quantity_on_hand) = 1
    and
    (select count(*) from public.warehouse_stock s
      where s.organization_id = p_org and s.warehouse_id = p_warehouse
        and s.canonical_product_id = p_product) = 1
    and exists (
      select 1 from public.bodega_motil_movement_book_v1 m
      where m.organization_id = p_org and m.stock_id = p_stock
        and m.posting_state = 'posted' and m.movement_kind = 'opening'
    )
    and (
      select coalesce(sum(m.quantity_delta), 0)
      from public.bodega_motil_movement_book_v1 m
      where m.organization_id = p_org and m.stock_id = p_stock and m.posting_state = 'posted'
    ) = (select s.quantity_on_hand from public.warehouse_stock s where s.id = p_stock and s.organization_id = p_org)
  , false);
$$;
revoke all on function public.motil_voucher_book_consistent_v1(uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.motil_voucher_book_consistent_v1(uuid,uuid,uuid,uuid) to service_role;

create or replace function public.motil_seed_central_opening_from_laudus_v1(
  p_org uuid, p_actor uuid, p_mode text, p_request_id uuid,
  p_max_items integer default 200, p_product_ids uuid[] default null
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, canonical, pg_temp
as $$
declare
  v_warehouse_id uuid;
  v_max integer := least(greatest(coalesce(p_max_items, 200), 1), 500);
  v_batch public.motil_central_seed_batches_v1%rowtype;
  v_item_req uuid;
  v_count_id uuid;
  v_product canonical.products%rowtype;
  r record;
  v_seeded integer := 0;
  v_seeded_qty numeric := 0;
  v_summary jsonb;
begin
  if p_org is null or p_actor is null then raise exception 'not_authorized'; end if;
  if p_mode not in ('preview', 'execute') then raise exception 'invalid_seed_mode'; end if;
  if not exists(select 1 from public.profiles where id=p_actor and organization_id=p_org and status='active') then
    raise exception 'not_authorized';
  end if;
  select id into v_warehouse_id from public.warehouses where organization_id=p_org and code='002';
  if v_warehouse_id is null then raise exception 'central_warehouse_not_configured'; end if;

  if p_mode = 'preview' then
    with pool as (
      select v.canonical_product_id, v.sku, v.description, v.unit_of_measure,
             v.source_quantity, v.source_cutoff,
             (p.id is not null and p.is_active and p.validation_status='valid'
               and nullif(btrim(p.unit),'') is not null and p.unit=v.unit_of_measure) as clean_identity,
             exists(select 1 from public.warehouse_stock ws
               where ws.organization_id=p_org and ws.warehouse_id=v_warehouse_id
                 and ws.canonical_product_id=v.canonical_product_id) as has_stock_row
      from public.bodega_central_stock_canonicalization_preview_v1 v
      left join canonical.products p on p.id=v.canonical_product_id and p.organization_id=v.organization_id
      where v.organization_id=p_org and v.canonicalization_state='candidate_create_opening_row'
        and v.source_quantity>0
        and (p_product_ids is null or cardinality(p_product_ids)=0 or v.canonical_product_id = any(p_product_ids))
    ), ready as (
      select * from pool where clean_identity and not has_stock_row order by sku, canonical_product_id
    ), chosen as (
      select * from ready limit v_max
    ), stats as (
      select
        (select count(*) from pool where clean_identity and not has_stock_row) as ready_n,
        (select count(*) from pool where not clean_identity) as invalid_identity_n,
        (select count(*) from pool where clean_identity and has_stock_row) as already_opened_n,
        (select coalesce(sum(source_quantity),0) from chosen) as chosen_qty,
        (select min(source_cutoff) from chosen) as min_cutoff,
        (select max(source_cutoff) from chosen) as max_cutoff
    )
    select jsonb_build_object(
      'mode', 'preview',
      'readyCandidates', stats.ready_n,
      'excludedInvalidIdentity', stats.invalid_identity_n,
      'alreadyHasCentralStockRow', stats.already_opened_n,
      'batchSize', least(stats.ready_n, v_max),
      'batchQuantitySum', stats.chosen_qty,
      'sourceCutoffMin', stats.min_cutoff,
      'sourceCutoffMax', stats.max_cutoff,
      'sample', (select coalesce(jsonb_agg(jsonb_build_object(
        'productId', c.canonical_product_id, 'sku', c.sku, 'quantity', c.source_quantity,
        'unit', c.unit_of_measure, 'sourceCutoff', c.source_cutoff)), '[]'::jsonb)
        from (select * from chosen limit 25) c)
    ) into v_summary from stats;
    return v_summary;
  end if;

  -- execute: only the warehouse head authorized for direct own opening (Esteban)
  if p_request_id is null then raise exception 'request_id_required'; end if;
  if not public.motil_bodega_can_confirm_own_opening_v1(p_org, v_warehouse_id, p_actor) then
    raise exception 'seed_requires_warehouse_head_confirmation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('central-seed:'||p_org::text, 0));
  select * into v_batch from public.motil_central_seed_batches_v1
    where organization_id=p_org and request_id=p_request_id for update;
  if found then
    if v_batch.actor_profile_id is distinct from p_actor
      or v_batch.max_items is distinct from v_max
      or v_batch.product_ids is distinct from p_product_ids then
      raise exception 'seed_batch_idempotency_conflict';
    end if;
    return v_batch.summary || jsonb_build_object('replayed', true);
  end if;

  for r in
    select v.canonical_product_id, v.source_quantity, v.source_cutoff
    from public.bodega_central_stock_canonicalization_preview_v1 v
    join canonical.products p on p.id=v.canonical_product_id and p.organization_id=p_org
      and p.is_active and p.validation_status='valid'
      and nullif(btrim(p.product_code),'') is not null and nullif(btrim(p.unit),'') is not null
      and p.unit=v.unit_of_measure
    where v.organization_id=p_org and v.canonicalization_state='candidate_create_opening_row'
      and v.source_quantity>0
      and not exists(select 1 from public.warehouse_stock ws
        where ws.organization_id=p_org and ws.warehouse_id=v_warehouse_id
          and ws.canonical_product_id=v.canonical_product_id)
      and (p_product_ids is null or cardinality(p_product_ids)=0 or v.canonical_product_id = any(p_product_ids))
    order by v.sku, v.canonical_product_id
    limit v_max
  loop
    v_item_req := md5(p_request_id::text || ':' || r.canonical_product_id::text)::uuid;
    select * into v_product from canonical.products where id=r.canonical_product_id and organization_id=p_org;
    insert into public.bodega_motil_stock_counts_v1(
      organization_id,warehouse_id,canonical_product_id,product_code,product_name,unit_of_measure,
      counted_quantity,counted_by,note,evidence_reference,request_id
    ) values (
      p_org,v_warehouse_id,v_product.id,v_product.product_code,v_product.name,v_product.unit,
      r.source_quantity,p_actor,
      left('Apertura inicial MOTIL con espejo de saldo Laudus Central 002 al '||coalesce(r.source_cutoff::text,'s/f'),1000),
      left('laudus_central_002_snapshot:'||coalesce(r.source_cutoff::text,'s/f'),500),
      v_item_req
    ) returning id into v_count_id;
    -- Reuses count validation, own-opening confirmation review, stock creation,
    -- activation, stock_movements + movement book trigger and OT coverage sync.
    perform public.motil_bodega_movement_command_v1(p_org, p_actor, 'opening', jsonb_build_object(
      'requestId', v_item_req, 'countId', v_count_id, 'confirmOwnOpening', true,
      'seedBatchId', p_request_id, 'seedSource', 'laudus_central_002'
    ));
    v_seeded := v_seeded + 1;
    v_seeded_qty := v_seeded_qty + r.source_quantity;
  end loop;

  v_summary := jsonb_build_object(
    'mode', 'execute',
    'seeded', v_seeded,
    'seededQuantitySum', v_seeded_qty,
    'source', 'laudus_central_002',
    'replayed', false
  );
  insert into public.motil_central_seed_batches_v1(
    organization_id,request_id,actor_profile_id,max_items,product_ids,summary
  ) values (p_org,p_request_id,p_actor,v_max,p_product_ids,v_summary);
  return v_summary;
end;
$$;
revoke all on function public.motil_seed_central_opening_from_laudus_v1(uuid,uuid,text,uuid,integer,uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.motil_seed_central_opening_from_laudus_v1(uuid,uuid,text,uuid,integer,uuid[]) to service_role;

-- Lift the 15-material pilot cap in the deployed movement command so full Central
-- stock can be opened. Keeps every other check (verifier assignment, zero new
-- position, review, idempotency, unit validation) intact.
do $migration$
declare
  d text;
  cap_block text := $cap$    if not exists(select 1 from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id and s.canonical_product_id=v_product.id)
      and (select count(distinct s.canonical_product_id)
      from public.warehouse_voucher_stock_activation a
      join public.warehouse_stock s on s.id=a.stock_id
      where s.organization_id=p_organization_id and s.warehouse_id=v_warehouse.id) >= 15 then
      raise exception 'pilot_material_limit_reached';
    end if;
$cap$;
  patched text;
begin
  select pg_get_functiondef('public.motil_bodega_movement_command_v1(uuid,uuid,text,jsonb)'::regprocedure) into d;
  if position('pilot_material_limit_reached' in d)=0 then
    -- Already lifted (idempotent re-run).
    return;
  end if;
  if position(cap_block in d)=0
     or length(d)-length(replace(d,cap_block,''))<>length(cap_block) then
    raise exception 'unexpected movement command cap block; review migration before applying';
  end if;
  patched := replace(d, cap_block, '');
  execute patched;
end;
$migration$;

-- Switch voucher stock discount from Laudus 'aligned' to MOTIL's own verified
-- opening + movement book consistency, and fail closed for activated MOTIL items
-- when their book no longer matches balance.
do $migration$
declare
  d text;
  gate_old text := $g$is_stock_reconciled := v_stock_id is not null
      and source_state='aligned'
      and exists(
        select 1
        from public.warehouse_voucher_stock_activation activation
        join public.bodega_motil_stock_counts_v1 c on c.id=activation.count_id
        join public.bodega_motil_stock_count_reviews_v1 r on r.count_id=c.id
        where activation.stock_id=v_stock_id
          and c.organization_id=p_org
          and c.warehouse_id=v.warehouse_id
          and c.canonical_product_id=ln.canonical_product_id
          and r.decision='approved_for_opening'
      );
$g$;
  gate_new text := $gn$is_stock_reconciled := v_stock_id is not null
      and public.motil_voucher_book_consistent_v1(p_org,v.warehouse_id,ln.canonical_product_id,v_stock_id)
      and exists(
        select 1
        from public.warehouse_voucher_stock_activation activation
        join public.bodega_motil_stock_counts_v1 c on c.id=activation.count_id
        join public.bodega_motil_stock_count_reviews_v1 r on r.count_id=c.id
        where activation.stock_id=v_stock_id
          and c.organization_id=p_org
          and c.warehouse_id=v.warehouse_id
          and c.canonical_product_id=ln.canonical_product_id
          and r.decision='approved_for_opening'
      );
    if v_stock_id is not null and not is_stock_reconciled and exists(
      select 1
      from public.warehouse_voucher_stock_activation activation
      join public.bodega_motil_stock_counts_v1 c on c.id=activation.count_id
      where activation.stock_id=v_stock_id
        and c.organization_id=p_org
        and c.warehouse_id=v.warehouse_id
        and c.canonical_product_id=ln.canonical_product_id
    ) then raise exception 'motil_book_out_of_sync'; end if;
$gn$;
  patched text;
begin
  select pg_get_functiondef('public.warehouse_voucher_command_v1(uuid,uuid,text,jsonb)'::regprocedure) into d;
  if position('motil_voucher_book_consistent_v1' in d)>0 then
    return;
  end if;
  if position(gate_old in d)=0
     or length(d)-length(replace(d,gate_old,''))<>length(gate_old)
     or position('stock_reconciliation_ack_required' in d)=0
     or position('insufficient_available' in d)=0 then
    raise exception 'unexpected voucher stock contract; review migration before applying';
  end if;
  patched := replace(d, gate_old, gate_new);
  execute patched;
end;
$migration$;

notify pgrst, 'reload schema';
