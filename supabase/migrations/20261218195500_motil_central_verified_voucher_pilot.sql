-- First native voucher SKU per organization. Applying this migration selects no
-- material and changes no opening, historical delivery, or available balance.
create table public.motil_central_voucher_pilot_v1 (
  organization_id uuid primary key references public.organizations(id),
  warehouse_id uuid not null references public.warehouses(id),
  canonical_product_id uuid not null references canonical.products(id),
  stock_id uuid not null references public.warehouse_stock(id),
  count_id uuid not null references public.bodega_motil_stock_counts_v1(id),
  selected_by uuid not null references public.profiles(id),
  selected_at timestamptz not null default now()
);
alter table public.motil_central_voucher_pilot_v1 enable row level security;
revoke all on public.motil_central_voucher_pilot_v1 from public, anon, authenticated, service_role;

create function public.motil_central_voucher_opening_verified_v1(
  p_org uuid,p_warehouse uuid,p_product uuid,p_stock uuid,p_count uuid
) returns boolean language sql stable security definer
set search_path=pg_catalog,public,canonical,pg_temp as $$
  select exists (
    select 1
    from public.warehouse_stock s
    join public.warehouses w on w.id=s.warehouse_id and w.organization_id=s.organization_id and w.code='002'
    join canonical.products p on p.id=s.canonical_product_id and p.organization_id=s.organization_id
      and p.is_active and p.validation_status='valid' and nullif(btrim(p.unit),'') is not null
    join public.warehouse_voucher_stock_activation a on a.stock_id=s.id and a.count_id=p_count
    join public.bodega_motil_stock_counts_v1 c on c.id=a.count_id and c.organization_id=s.organization_id
      and c.warehouse_id=s.warehouse_id and c.canonical_product_id=s.canonical_product_id and c.unit_of_measure=p.unit
    join public.bodega_motil_movement_book_v1 op on op.count_id=c.id and op.organization_id=s.organization_id
      and op.warehouse_id=s.warehouse_id and op.canonical_product_id=s.canonical_product_id and op.stock_id=s.id
      and op.movement_kind='opening' and op.posting_state='posted' and op.unit_of_measure=p.unit
      and op.balance_after=c.counted_quantity and op.quantity_delta=c.counted_quantity
    where s.id=p_stock and s.organization_id=p_org and s.warehouse_id=p_warehouse and s.canonical_product_id=p_product
      and s.quantity_on_hand>=0 and s.quantity_reserved between 0 and s.quantity_on_hand
      and exists(select 1 from public.bodega_motil_stock_count_reviews_v1 r
        where r.count_id=c.id and r.organization_id=s.organization_id and r.decision='approved_for_opening')
      and not exists(select 1 from public.warehouse_stock other
        where other.organization_id=s.organization_id and other.warehouse_id=s.warehouse_id
          and other.canonical_product_id=s.canonical_product_id and other.id<>s.id)
      and not exists(select 1 from public.warehouse_voucher_stock_reconciliation_queue q
        where q.organization_id=s.organization_id and q.warehouse_id=s.warehouse_id
          and q.canonical_product_id=s.canonical_product_id and q.status='pending' and q.created_at>=c.counted_at)
      and s.quantity_on_hand = (select sum(m.quantity_delta) from public.bodega_motil_movement_book_v1 m
        where m.organization_id=s.organization_id and m.warehouse_id=s.warehouse_id
          and m.canonical_product_id=s.canonical_product_id and m.stock_id=s.id
          and m.posting_state='posted' and m.book_sequence>=op.book_sequence
        having bool_and(m.unit_of_measure=p.unit))
  );
$$;
revoke all on function public.motil_central_voucher_opening_verified_v1(uuid,uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;

-- Keep both the activation and its current validity visible even when the book
-- stops agreeing. The command uses the same predicate under the stock lock.
create view public.motil_central_voucher_pilot_status_v1 with (security_invoker=false) as
select s.organization_id,s.warehouse_id,s.canonical_product_id,s.count_id,
       public.motil_central_voucher_opening_verified_v1(s.organization_id,s.warehouse_id,s.canonical_product_id,s.stock_id,s.count_id) as verified
from public.motil_central_voucher_pilot_v1 s;
revoke all on public.motil_central_voucher_pilot_status_v1 from public, anon, authenticated, service_role;
grant select on public.motil_central_voucher_pilot_status_v1 to service_role;
-- The service-only view calls the guarded verifier even without direct table grants.
grant execute on function public.motil_central_voucher_opening_verified_v1(uuid,uuid,uuid,uuid,uuid) to service_role;

create function public.motil_select_central_voucher_pilot_v1(p_org uuid,p_actor uuid,p_product uuid,p_count uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
  v_warehouse uuid;
  v_stock uuid;
  v_existing public.motil_central_voucher_pilot_v1%rowtype;
begin
  select id into strict v_warehouse from public.warehouses where organization_id=p_org and code='002';
  if not public.motil_bodega_can_confirm_own_opening_v1(p_org,v_warehouse,p_actor)
     or not exists(select 1 from public.warehouse_voucher_settings where organization_id=p_org and enabled is true)
  then raise exception 'not_authorized'; end if;
  perform pg_advisory_xact_lock(hashtextextended('central-native-voucher:'||p_org::text,0));
  select * into v_existing from public.motil_central_voucher_pilot_v1 where organization_id=p_org;
  if found then
    if v_existing.canonical_product_id=p_product and v_existing.count_id=p_count then return; end if;
    raise exception 'central_voucher_pilot_already_selected';
  end if;
  select id into strict v_stock from public.warehouse_stock
    where organization_id=p_org and warehouse_id=v_warehouse and canonical_product_id=p_product for update;
  if p_count is distinct from (select c.id from public.bodega_motil_stock_counts_v1 c
      where c.organization_id=p_org and c.warehouse_id=v_warehouse and c.canonical_product_id=p_product
      order by c.counted_at desc,c.id desc limit 1)
     or not public.motil_central_voucher_opening_verified_v1(p_org,v_warehouse,p_product,v_stock,p_count)
    then raise exception 'central_voucher_opening_unverified'; end if;
  insert into public.motil_central_voucher_pilot_v1(organization_id,warehouse_id,canonical_product_id,stock_id,count_id,selected_by)
  values(p_org,v_warehouse,p_product,v_stock,p_count,p_actor);
exception when no_data_found or too_many_rows then
  raise exception 'central_voucher_opening_unverified';
end;
$$;
revoke all on function public.motil_select_central_voucher_pilot_v1(uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.motil_select_central_voucher_pilot_v1(uuid,uuid,uuid,uuid) to service_role;

-- Preserve roles, QR, event idempotency, stock lock, availability and ledger
-- posting in the existing command. Only the selected Central SKU can use its
-- reviewed MOTIL opening instead of Laudus alignment. It must never fall back
-- to acknowledging an unreconciled delivery when its local book stops matching.
do $migration$
declare
  old_definition text;
  start_at integer;
  finish_at integer;
  source_anchor text := '    select coalesce(max(reconciliation_state),''missing_source'')';
  gate text := '    if not is_stock_reconciled then';
  native_gate text := $block$
    if exists(select 1 from public.motil_central_voucher_pilot_v1 pil
      where pil.organization_id=p_org and pil.warehouse_id=v.warehouse_id
        and pil.canonical_product_id=ln.canonical_product_id) then
      if v_stock_id is null or not exists(select 1 from public.motil_central_voucher_pilot_v1 pil
        where pil.organization_id=p_org and pil.warehouse_id=v.warehouse_id
          and pil.canonical_product_id=ln.canonical_product_id and pil.stock_id=v_stock_id
          and public.motil_central_voucher_opening_verified_v1(p_org,v.warehouse_id,ln.canonical_product_id,v_stock_id,pil.count_id))
        then raise exception 'central_voucher_opening_unverified'; end if;
      is_stock_reconciled := true;
    else
$block$;
begin
  select pg_get_functiondef('public.warehouse_voucher_command_v1(uuid,uuid,text,jsonb)'::regprocedure)
  into old_definition;
  start_at := position(source_anchor in old_definition);
  finish_at := position(gate in old_definition);
  if start_at=0 or finish_at<=start_at
     or length(old_definition)-length(replace(old_definition,source_anchor,''))<>length(source_anchor)
     or length(old_definition)-length(replace(old_definition,gate,''))<>length(gate)
     or position('source_state=''aligned''' in old_definition)=0
     or position('insufficient_available' in old_definition)=0
     or position('stock_reconciliation_ack_required' in old_definition)=0
  then raise exception 'unexpected voucher stock contract; review migration before applying'; end if;
  execute substr(old_definition,1,start_at-1) || native_gate ||
    substr(old_definition,start_at,finish_at-start_at) || E'    end if;\n' ||
    substr(old_definition,finish_at);
end;
$migration$;
notify pgrst, 'reload schema';
