-- Piloto de Bodega Central 002: tras publicar aperturas, recepciones o ajustes en el
-- libro de movimientos MOTIL, reserva stock libre de bodega 002 para los requerimientos
-- de materiales de OT ACTIVAS que lo soliciten y actualiza su cobertura almacenada
-- (quantity_available = reservado + entregado_neto, misma formula de produccion).
-- No toca saldos en la migracion, no modifica asignaciones de verificadores, no toca
-- OT completadas/canceladas ni reservas existentes de otras OT.

create or replace function public.motil_sync_pilot_book_to_ot_supply_v1(
  p_organization_id uuid,
  p_canonical_product_id uuid,
  p_actor_profile_id uuid default null
) returns integer
language plpgsql
security definer
set search_path = public, canonical, pg_temp
as $fn$
declare
  v_req record;
  v_stock record;
  v_existing_reserved numeric;
  v_issued numeric;
  v_needed numeric;
  v_take numeric;
  v_available numeric;
  v_new_status text;
  v_reserved_units numeric := 0;
begin
  if p_organization_id is null or p_canonical_product_id is null then
    return 0;
  end if;

  for v_req in
    select r.id, r.work_order_id, r.quantity_required, w.canonical_asset_id
    from public.work_order_material_requirements r
    join public.maintenance_work_orders w
      on w.id = r.work_order_id and w.organization_id = r.organization_id
    where r.organization_id = p_organization_id
      and r.canonical_product_id = p_canonical_product_id
      and r.status <> 'cancelled'
      and lower(coalesce(w.status, '')) in ('open','assigned','pending','planned','in_progress','paused')
    order by r.required_date nulls last, r.created_at, r.id
  loop
    select
      coalesce(sum(case when wp.status = 'reserved' then greatest(coalesce(wp.quantity_reserved,0),0) else 0 end), 0),
      coalesce(sum(case when wp.status <> 'cancelled' then greatest(coalesce(wp.quantity_issued,0) - coalesce(wp.quantity_returned,0),0) else 0 end), 0)
      into v_existing_reserved, v_issued
    from public.work_order_parts wp
    where wp.organization_id = p_organization_id
      and wp.work_order_id = v_req.work_order_id
      and wp.canonical_product_id = p_canonical_product_id
      and wp.status <> 'cancelled';

    v_needed := greatest(ceil(coalesce(v_req.quantity_required, 0) - v_issued - v_existing_reserved)::numeric, 0);

    if v_needed > 0 then
      for v_stock in
        select ws.id, ws.quantity_on_hand, ws.quantity_reserved, ws.unit_cost
        from public.warehouse_stock ws
        join public.warehouses wh on wh.id = ws.warehouse_id and wh.organization_id = ws.organization_id
        where ws.organization_id = p_organization_id
          and wh.code = '002'
          and ws.canonical_product_id = p_canonical_product_id
          and coalesce(ws.quantity_available, 0) > 0
        order by ws.expiry_date nulls last, ws.created_at, ws.id
        for update of ws
      loop
        exit when v_needed <= 0;
        v_take := least(v_needed, floor(greatest(coalesce(v_stock.quantity_on_hand,0) - coalesce(v_stock.quantity_reserved,0),0)))::numeric;
        if v_take <= 0 then continue; end if;

        update public.warehouse_stock ws
          set quantity_reserved = coalesce(ws.quantity_reserved, 0) + v_take,
              updated_at = now()
        where ws.id = v_stock.id and ws.organization_id = p_organization_id;

        insert into public.work_order_parts(
          organization_id, work_order_id, canonical_asset_id, canonical_product_id,
          warehouse_stock_id, quantity_requested, quantity_reserved, quantity_issued,
          quantity_installed, quantity_returned, unit_cost, status, created_by
        ) values (
          p_organization_id, v_req.work_order_id, v_req.canonical_asset_id, p_canonical_product_id,
          v_stock.id, v_take, v_take, 0, 0, 0, coalesce(v_stock.unit_cost, 0), 'reserved',
          p_actor_profile_id
        );

        v_needed := v_needed - v_take;
        v_reserved_units := v_reserved_units + v_take;
      end loop;
    end if;
  end loop;

  for v_req in
    select r.id, r.work_order_id, r.quantity_required, r.quantity_available, r.status
    from public.work_order_material_requirements r
    join public.maintenance_work_orders w
      on w.id = r.work_order_id and w.organization_id = r.organization_id
    where r.organization_id = p_organization_id
      and r.canonical_product_id = p_canonical_product_id
      and r.status <> 'cancelled'
      and lower(coalesce(w.status, '')) in ('open','assigned','pending','planned','in_progress','paused')
  loop
    select
      coalesce(sum(case when wp.status = 'reserved' then greatest(coalesce(wp.quantity_reserved,0),0) else 0 end), 0)
        + coalesce(sum(case when wp.status <> 'cancelled' then greatest(coalesce(wp.quantity_issued,0) - coalesce(wp.quantity_returned,0),0) else 0 end), 0)
      into v_available
    from public.work_order_parts wp
    where wp.organization_id = p_organization_id
      and wp.work_order_id = v_req.work_order_id
      and wp.canonical_product_id = p_canonical_product_id
      and wp.status <> 'cancelled';

    v_new_status := case when v_available >= coalesce(v_req.quantity_required, 0) then 'covered' else 'procurement_needed' end;
    if v_available is distinct from v_req.quantity_available or v_new_status is distinct from v_req.status then
      update public.work_order_material_requirements r
        set quantity_available = v_available, status = v_new_status, updated_at = now()
      where r.id = v_req.id;
    end if;
  end loop;

  return coalesce(v_reserved_units::integer, 0);
end;
$fn$;

create or replace function public.motil_trg_pilot_book_ot_supply_sync_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, canonical, pg_temp
as $trg$
begin
  if new.canonical_product_id is not null and new.movement_kind in ('opening','receipt','adjustment') then
    perform public.motil_sync_pilot_book_to_ot_supply_v1(new.organization_id, new.canonical_product_id, new.actor_profile_id);
  end if;
  return new;
end;
$trg$;

revoke all on function public.motil_sync_pilot_book_to_ot_supply_v1(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.motil_sync_pilot_book_to_ot_supply_v1(uuid, uuid, uuid) to service_role;
revoke all on function public.motil_trg_pilot_book_ot_supply_sync_v1() from public, anon, authenticated, service_role;

drop trigger if exists bodega_motil_book_sync_ot_supply_v1 on public.bodega_motil_movement_book_v1;
create trigger bodega_motil_book_sync_ot_supply_v1
after insert on public.bodega_motil_movement_book_v1
for each row execute function public.motil_trg_pilot_book_ot_supply_sync_v1();

comment on function public.motil_sync_pilot_book_to_ot_supply_v1(uuid, uuid, uuid) is
'Internal helper invoked by pilot movement book AFTER INSERT trigger: reserves free Central (002) stock to non-cancelled requirements on ACTIVE work orders and recomputes stored reserved/issued coverage. Never touches completed/cancelled OTs or existing reservations.';
