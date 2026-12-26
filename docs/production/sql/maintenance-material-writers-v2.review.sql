-- MB-11 REVIEW ARTIFACT ONLY. NOT A MIGRATION. DO NOT APPLY TO PRODUCTION.
-- Source: production pg_get_functiondef, read-only; reviewed against PR #311 exact 52589a98bb9848330451c0c2fb899a465c49bb1e.
-- Nine replacements preserve signatures, security attributes, defaults and grants by CREATE OR REPLACE.
-- Review tests: disposable same-schema fixture only, wrap candidate and rollback.
-- Purchase receipt deliberately excluded; warehouse/batch and procurement ordering gate unresolved.
-- No historic close receipt or snapshot is modified by this proposal.

CREATE OR REPLACE FUNCTION public.install_work_order_part(p_organization_id uuid, p_work_order_part_id uuid, p_quantity integer, p_actor_id uuid DEFAULT NULL::uuid, p_actor_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS work_order_parts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical'
AS $function$
declare
  v_part public.work_order_parts;
  v_parent_id uuid;
  v_available integer;
begin
  if p_quantity is null or p_quantity <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;

  -- Discover the parent without taking a child lock; prove the link again below.
  select wp.work_order_id into v_parent_id
  from public.work_order_parts wp
  where wp.id = p_work_order_part_id and wp.organization_id = p_organization_id;
  if not found then raise exception 'Repuesto de OT no encontrado'; end if;
  perform 1 from public.maintenance_work_orders w
  where w.id = v_parent_id and w.organization_id = p_organization_id
  for update;
  if not found then raise exception 'Repuesto de OT no encontrado'; end if;

  select * into v_part
  from public.work_order_parts
  where id = p_work_order_part_id and organization_id = p_organization_id and work_order_id = v_parent_id
  for update;

  if not found then raise exception 'Repuesto de OT no encontrado'; end if;

  v_available := coalesce(v_part.quantity_issued,0) - coalesce(v_part.quantity_installed,0) - coalesce(v_part.quantity_returned,0);
  if p_quantity > v_available then raise exception 'Cantidad superior a la disponible para instalar: %', v_available; end if;

  update public.work_order_parts
  set quantity_installed = coalesce(quantity_installed,0) + p_quantity,
      status = case when coalesce(quantity_installed,0) + p_quantity = coalesce(quantity_issued,0) - coalesce(quantity_returned,0) then 'installed' else 'partially_installed' end,
      installed_at = now(), installed_by = p_actor_id,
      notes = coalesce(p_notes, notes), updated_at = now()
  where id = p_work_order_part_id
  returning * into v_part;

  insert into public.work_order_events(organization_id, work_order_id, canonical_asset_id, event_type, event_at, actor_id, actor_name, source_table, source_record_id, summary, payload)
  values (p_organization_id, v_part.work_order_id, v_part.canonical_asset_id, 'part_installed', now(), p_actor_id, p_actor_name, 'work_order_parts', v_part.id::text,
          'Repuesto instalado en el activo', jsonb_build_object('quantity',p_quantity,'product_id',v_part.canonical_product_id,'unit_cost',v_part.unit_cost));
  return v_part;
end;
$function$;

CREATE OR REPLACE FUNCTION public.issue_available_materials_to_work_order_v2(p_organization_id uuid, p_work_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $function$
declare
  v_wo public.maintenance_work_orders%rowtype;
  v_part record;
  v_stock record;
  v_move_id uuid;
  v_qty integer;
  v_count integer := 0;
  v_units integer := 0;
begin
  select * into v_wo from public.maintenance_work_orders
  where id=p_work_order_id and organization_id=p_organization_id for update;
  if not found then raise exception 'OT no encontrada en la organización'; end if;

  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id=public.current_application_user_id()
      and ur.organization_id=p_organization_id
  ) then raise exception 'Sin acceso a la organización'; end if;

  if v_wo.status in ('completed','cancelled','closed') then
    raise exception 'La OT no admite nuevas entregas de repuestos';
  end if;

  perform public.refresh_work_order_supply_need(p_work_order_id);

  for v_part in
    select wp.* from public.work_order_parts wp
    where wp.organization_id=p_organization_id
      and wp.work_order_id=p_work_order_id
      and wp.status='reserved'
      and wp.quantity_reserved>0
    order by wp.created_at,wp.id
    for update
  loop
    select * into v_stock from public.warehouse_stock
    where id=v_part.warehouse_stock_id and organization_id=p_organization_id
    for update;
    if not found then raise exception 'Stock reservado no encontrado'; end if;

    v_qty := least(v_part.quantity_reserved, coalesce(v_stock.quantity_on_hand,0), coalesce(v_stock.quantity_reserved,0));
    if v_qty <= 0 then continue; end if;

    update public.warehouse_stock
    set quantity_on_hand=quantity_on_hand-v_qty,
        quantity_reserved=greatest(quantity_reserved-v_qty,0),
        updated_at=now()
    where id=v_stock.id;

    insert into public.stock_movements(
      organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,
      work_order_id,canonical_asset_id,canonical_product_id,unit_cost,total_cost,created_at
    ) values (
      p_organization_id,v_stock.id,'issue',v_qty,'work_order',p_work_order_id,auth.uid(),'Entrega de reserva a OT',
      p_work_order_id,v_wo.canonical_asset_id,v_part.canonical_product_id,v_part.unit_cost,v_qty*v_part.unit_cost,now()
    ) returning id into v_move_id;

    update public.work_order_parts
    set quantity_reserved=quantity_reserved-v_qty,
        quantity_issued=quantity_issued+v_qty,
        stock_movement_id=v_move_id,
        status=case when quantity_reserved-v_qty>0 then 'reserved' else 'issued' end,
        updated_at=now()
    where id=v_part.id;

    v_count := v_count + 1;
    v_units := v_units + v_qty;
  end loop;

  perform public.refresh_work_order_supply_need(p_work_order_id);

  if v_count>0 then
    insert into public.work_order_events(
      organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload
    ) values (
      p_organization_id,p_work_order_id,v_wo.canonical_asset_id,'materials_issued',public.current_application_user_id(),
      'work_order_parts',p_work_order_id::text,'Reservas de materiales entregadas a la OT',
      jsonb_build_object('lines_issued',v_count,'units_issued',v_units,'source','explicit_reservation')
    );
  end if;

  return jsonb_build_object('organization_id',p_organization_id,'work_order_id',p_work_order_id,'lines_issued',v_count,'units_issued',v_units);
end;
$function$;

CREATE OR REPLACE FUNCTION public.issue_work_order_part(p_work_order_id uuid, p_warehouse_stock_id uuid, p_quantity integer, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $function$
declare
  v_org uuid;
  v_asset uuid;
  v_status text;
  v_stock public.warehouse_stock%rowtype;
  v_product_id uuid;
  v_part_id uuid;
  v_movement_id uuid;
  v_actor_profile_id uuid;
  v_actor_auth_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'La cantidad debe ser mayor que cero';
  end if;

  select organization_id, canonical_asset_id, status
    into v_org, v_asset, v_status
  from public.maintenance_work_orders
  where id = p_work_order_id
  for update;

  if v_org is null then
    raise exception 'OT no encontrada';
  end if;

  v_actor_profile_id := public.current_application_user_id();

  if not exists (
    select 1
    from public.user_roles
    where user_id = v_actor_profile_id
      and organization_id = v_org
  ) then
    raise exception 'Sin acceso a la organización';
  end if;

  if v_status in ('completed','cancelled','closed') then
    raise exception 'La OT no admite nuevas entregas de repuestos';
  end if;

  select l.auth_user_id
    into v_actor_auth_id
  from public.auth_profile_identity_links l
  where l.profile_id = v_actor_profile_id
  limit 1;

  if v_actor_auth_id is null
     and exists (select 1 from auth.users u where u.id = v_actor_profile_id) then
    v_actor_auth_id := v_actor_profile_id;
  end if;

  if v_asset is null then
    raise exception 'La OT debe estar vinculada a un activo canónico';
  end if;

  select * into v_stock
  from public.warehouse_stock
  where id = p_warehouse_stock_id
    and organization_id = v_org
  for update;

  if v_stock.id is null then
    raise exception 'Stock no encontrado';
  end if;

  if coalesce(v_stock.quantity_available, v_stock.quantity_on_hand - v_stock.quantity_reserved, 0) < p_quantity then
    raise exception 'Stock disponible insuficiente';
  end if;

  select id into v_product_id
  from canonical.products
  where organization_id = v_org
    and lower(trim(product_code)) = lower(trim(v_stock.part_code))
  limit 1;

  if v_product_id is null then
    raise exception 'El repuesto no está vinculado al catálogo canónico';
  end if;

  update public.warehouse_stock
  set quantity_on_hand = quantity_on_hand - p_quantity,
      updated_at = now()
  where id = v_stock.id;

  insert into public.stock_movements (
    organization_id, stock_id, movement_type, quantity,
    reference_doc, reference_id, work_order_id,
    canonical_asset_id, canonical_product_id,
    unit_cost, total_cost, performed_by, reason, notes
  ) values (
    v_org, v_stock.id, 'issue', p_quantity,
    'maintenance_work_order', p_work_order_id, p_work_order_id,
    v_asset, v_product_id,
    coalesce(v_stock.unit_cost, 0), p_quantity * coalesce(v_stock.unit_cost, 0),
    v_actor_auth_id, 'Consumo en orden de trabajo', p_notes
  ) returning id into v_movement_id;

  insert into public.work_order_parts (
    organization_id, work_order_id, canonical_asset_id,
    canonical_product_id, warehouse_stock_id, stock_movement_id,
    quantity_requested, quantity_reserved, quantity_issued,
    unit_cost, status, notes, created_by
  ) values (
    v_org, p_work_order_id, v_asset,
    v_product_id, v_stock.id, v_movement_id,
    p_quantity, p_quantity, p_quantity,
    coalesce(v_stock.unit_cost, 0), 'issued', p_notes, v_actor_profile_id
  ) returning id into v_part_id;

  insert into public.work_order_events (
    organization_id, work_order_id, canonical_asset_id,
    event_type, actor_id, source_table, source_record_id,
    summary, payload
  ) values (
    v_org, p_work_order_id, v_asset,
    'part_issued', v_actor_profile_id, 'work_order_parts', v_part_id::text,
    'Repuesto entregado desde inventario',
    jsonb_build_object(
      'product_id', v_product_id,
      'part_code', v_stock.part_code,
      'part_name', v_stock.part_name,
      'quantity', p_quantity,
      'unit_cost', coalesce(v_stock.unit_cost, 0),
      'total_cost', p_quantity * coalesce(v_stock.unit_cost, 0),
      'stock_movement_id', v_movement_id
    )
  );

  return v_part_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_available_materials_to_work_order_v1(p_organization_id uuid, p_work_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $function$
declare
  v_wo public.maintenance_work_orders%rowtype;
  v_req record;
  v_stock record;
  v_existing_reserved integer;
  v_issued numeric;
  v_needed integer;
  v_take integer;
  v_reserved_units integer := 0;
  v_lines integer := 0;
begin
  select * into v_wo
  from public.maintenance_work_orders
  where id = p_work_order_id
    and organization_id = p_organization_id
  for update;

  if not found then raise exception 'OT no encontrada en la organización'; end if;

  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = public.current_application_user_id()
      and ur.organization_id = p_organization_id
  ) then
    raise exception 'Sin acceso a la organización';
  end if;

  if v_wo.status in ('completed','cancelled','closed') then
    raise exception 'La OT no admite nuevas reservas de repuestos';
  end if;

  for v_req in
    select r.*
    from public.work_order_material_requirements r
    where r.organization_id = p_organization_id
      and r.work_order_id = p_work_order_id
      and r.status <> 'cancelled'
    order by r.created_at, r.id
    for update
  loop
    select coalesce(sum(greatest(coalesce(wp.quantity_reserved,0),0)) filter (where wp.status='reserved'),0)::integer,
           coalesce(sum(greatest(wp.quantity_issued - wp.quantity_returned,0)),0)
      into v_existing_reserved, v_issued
    from public.work_order_parts wp
    where wp.organization_id = p_organization_id
      and wp.work_order_id = p_work_order_id
      and wp.canonical_product_id = v_req.canonical_product_id
      and wp.status <> 'cancelled';

    v_needed := greatest(ceil(v_req.quantity_required - v_issued - v_existing_reserved)::integer, 0);

    if v_needed > 0 then
      for v_stock in
        select ws.id, ws.quantity_on_hand, ws.quantity_reserved, ws.quantity_available, ws.unit_cost
        from public.warehouse_stock ws
        where ws.organization_id = p_organization_id
          and ws.canonical_product_id = v_req.canonical_product_id
          and coalesce(ws.quantity_available,0) > 0
        order by ws.expiry_date nulls last, ws.created_at, ws.id
        for update
      loop
        exit when v_needed <= 0;
        v_take := least(v_needed, floor(greatest(coalesce(v_stock.quantity_on_hand,0) - coalesce(v_stock.quantity_reserved,0),0))::integer);
        if v_take <= 0 then continue; end if;

        update public.warehouse_stock
        set quantity_reserved = coalesce(quantity_reserved,0) + v_take,
            updated_at = now()
        where id = v_stock.id
          and organization_id = p_organization_id;

        insert into public.work_order_parts(
          organization_id, work_order_id, canonical_asset_id, canonical_product_id,
          warehouse_stock_id, quantity_requested, quantity_reserved, quantity_issued,
          quantity_installed, quantity_returned, unit_cost, status, created_by
        ) values (
          p_organization_id, p_work_order_id, v_wo.canonical_asset_id, v_req.canonical_product_id,
          v_stock.id, v_take, v_take, 0, 0, 0, coalesce(v_stock.unit_cost,0), 'reserved',
          public.current_application_user_id()
        );

        v_needed := v_needed - v_take;
        v_reserved_units := v_reserved_units + v_take;
        v_lines := v_lines + 1;
      end loop;
    end if;
  end loop;

  return jsonb_build_object(
    'organization_id', p_organization_id,
    'work_order_id', p_work_order_id,
    'reservation_lines', v_lines,
    'units_reserved', v_reserved_units
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_work_order_part(p_organization_id uuid, p_work_order_id uuid, p_part_record_id uuid, p_quantity integer, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_part public.work_order_parts%rowtype;
  v_stock public.warehouse_stock%rowtype;
  v_available integer;
  v_movement_id uuid;
  v_next_returned integer;
  v_next_status text;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'La cantidad a devolver debe ser mayor que cero';
  end if;

  perform 1 from public.maintenance_work_orders w
  where w.id = p_work_order_id and w.organization_id = p_organization_id
  for update;
  if not found then raise exception 'El repuesto no pertenece a esta orden'; end if;

  select * into v_part
  from public.work_order_parts
  where id = p_part_record_id
    and organization_id = p_organization_id
    and work_order_id = p_work_order_id
  for update;

  if not found then
    raise exception 'El repuesto no pertenece a esta orden';
  end if;

  v_available := greatest(0, coalesce(v_part.quantity_issued, 0) - coalesce(v_part.quantity_installed, 0) - coalesce(v_part.quantity_returned, 0));
  if p_quantity > v_available then
    raise exception 'Solo quedan % unidades disponibles para devolver', v_available;
  end if;

  select * into v_stock
  from public.warehouse_stock
  where id = v_part.warehouse_stock_id
    and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'No se encontró la existencia asociada';
  end if;

  update public.warehouse_stock
  set quantity_on_hand = coalesce(quantity_on_hand, 0) + p_quantity,
      updated_at = now()
  where id = v_stock.id;

  insert into public.stock_movements (
    organization_id, stock_id, movement_type, quantity, reference_doc,
    reference_id, reason, notes, work_order_id, canonical_asset_id,
    canonical_product_id, unit_cost, total_cost
  ) values (
    p_organization_id, v_stock.id, 'return', p_quantity, 'work_order',
    p_part_record_id, 'Repuesto no utilizado', p_notes, p_work_order_id,
    v_part.canonical_asset_id, v_part.canonical_product_id,
    v_part.unit_cost, p_quantity * v_part.unit_cost
  ) returning id into v_movement_id;

  v_next_returned := coalesce(v_part.quantity_returned, 0) + p_quantity;
  v_next_status := case
    when coalesce(v_part.quantity_installed, 0) = 0 and v_next_returned = coalesce(v_part.quantity_issued, 0) then 'returned'
    when coalesce(v_part.quantity_installed, 0) + v_next_returned = coalesce(v_part.quantity_issued, 0) then 'partially_returned'
    else 'issued'
  end;

  update public.work_order_parts
  set quantity_returned = v_next_returned,
      status = v_next_status,
      updated_at = now()
  where id = v_part.id;

  return v_movement_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_work_order_part(p_organization_id uuid, p_work_order_part_id uuid, p_quantity integer, p_actor_id uuid DEFAULT NULL::uuid, p_actor_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS work_order_parts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical'
AS $function$
declare
  v_part public.work_order_parts;
  v_parent_id uuid;
  v_available integer;
  v_movement_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;

  -- Discover the parent without taking a child lock; prove the link again below.
  select wp.work_order_id into v_parent_id
  from public.work_order_parts wp
  where wp.id = p_work_order_part_id and wp.organization_id = p_organization_id;
  if not found then raise exception 'Repuesto de OT no encontrado'; end if;
  perform 1 from public.maintenance_work_orders w
  where w.id = v_parent_id and w.organization_id = p_organization_id
  for update;
  if not found then raise exception 'Repuesto de OT no encontrado'; end if;

  select * into v_part from public.work_order_parts
  where id = p_work_order_part_id and organization_id = p_organization_id and work_order_id = v_parent_id for update;
  if not found then raise exception 'Repuesto de OT no encontrado'; end if;

  v_available := coalesce(v_part.quantity_issued,0) - coalesce(v_part.quantity_installed,0) - coalesce(v_part.quantity_returned,0);
  if p_quantity > v_available then raise exception 'Cantidad superior a la disponible para devolver: %', v_available; end if;

  update public.warehouse_stock
  set quantity_on_hand = coalesce(quantity_on_hand,0) + p_quantity, updated_at = now()
  where id = v_part.warehouse_stock_id and organization_id = p_organization_id;
  if not found then raise exception 'Stock de bodega no encontrado'; end if;

  insert into public.stock_movements(organization_id, stock_id, movement_type, quantity, reference_doc, reference_id, performed_by, reason, notes, work_order_id, canonical_asset_id, canonical_product_id, unit_cost, total_cost, created_at)
  values (p_organization_id, v_part.warehouse_stock_id, 'work_order_return', p_quantity, 'maintenance_work_order', v_part.work_order_id, p_actor_id, 'Devolución desde OT', p_notes, v_part.work_order_id, v_part.canonical_asset_id, v_part.canonical_product_id, v_part.unit_cost, p_quantity * coalesce(v_part.unit_cost,0), now())
  returning id into v_movement_id;

  update public.work_order_parts
  set quantity_returned = coalesce(quantity_returned,0) + p_quantity,
      status = case when coalesce(quantity_installed,0) + coalesce(quantity_returned,0) + p_quantity = coalesce(quantity_issued,0) then case when coalesce(quantity_installed,0)>0 then 'closed' else 'returned' end else 'partially_returned' end,
      notes = coalesce(p_notes, notes), updated_at = now()
  where id = p_work_order_part_id returning * into v_part;

  insert into public.work_order_events(organization_id, work_order_id, canonical_asset_id, event_type, event_at, actor_id, actor_name, source_table, source_record_id, summary, payload)
  values (p_organization_id, v_part.work_order_id, v_part.canonical_asset_id, 'part_returned', now(), p_actor_id, p_actor_name, 'stock_movements', v_movement_id::text,
          'Repuesto devuelto a bodega', jsonb_build_object('quantity',p_quantity,'product_id',v_part.canonical_product_id));
  return v_part;
end;
$function$;

CREATE OR REPLACE FUNCTION public.warehouse_voucher_command_v1(p_org uuid, p_actor uuid, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'canonical'
AS $function$
declare a public.warehouse_voucher_access; v public.warehouse_consumption_vouchers;
 cfg public.warehouse_voucher_settings; line jsonb; prod canonical.products;
 ln public.warehouse_consumption_voucher_lines; st public.warehouse_stock;
 previous public.warehouse_consumption_voucher_events; q numeric; rid uuid;
 v_parent_id uuid; receiver uuid; auth_actor uuid; result jsonb; ids uuid[]; v_stock_id uuid; movement_id uuid; is_stock_reconciled boolean; source_state text; reconciliation_reason text;
begin
 select * into cfg from public.warehouse_voucher_settings where organization_id=p_org for share;
 if cfg.enabled is distinct from true then raise exception 'pilot_disabled'; end if;
 select * into a from public.warehouse_voucher_access where organization_id=p_org and profile_id=p_actor and expires_at>now() for share;
 if a.profile_id is null or not exists(select 1 from public.profiles where id=p_actor and organization_id=p_org and status='active') then raise exception 'not_authorized'; end if;
 rid := (p_payload->>'requestId')::uuid;
 if rid is null then raise exception 'request_id_required'; end if;
 if p_action='create' then
  if not a.can_request then raise exception 'not_authorized'; end if;
  -- Serialize duplicate creates before checking the idempotency receipt.
  perform pg_advisory_xact_lock(hashtextextended(p_org::text||p_actor::text||rid::text,0));
  select * into v from public.warehouse_consumption_vouchers where organization_id=p_org and requested_by=p_actor and request_id=rid;
  if found then
   if v.request_payload<>p_payload then raise exception 'idempotency_conflict'; end if;
   return to_jsonb(v);
  end if;
  if not exists(select 1 from public.warehouses where id=(p_payload->>'warehouseId')::uuid and organization_id=p_org and code='002') then raise exception 'invalid_warehouse'; end if;
  perform 1 from public.maintenance_work_orders
  where id=(p_payload->>'workOrderId')::uuid and organization_id=p_org
    and created_by is not null and status not in ('completed','cancelled','closed')
  for update;
  if not found then raise exception 'invalid_work_order'; end if;
  receiver := (p_payload->>'receiverId')::uuid;
  if not exists(select 1 from public.profiles where id=receiver and organization_id=p_org and status='active') then raise exception 'invalid_receiver'; end if;
  if jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines') not between 1 and 15 then raise exception 'invalid_lines'; end if;
  insert into public.warehouse_consumption_vouchers(organization_id,warehouse_id,work_order_id,requested_by,receiver_id,reason,request_id,request_payload)
  values(p_org,(p_payload->>'warehouseId')::uuid,(p_payload->>'workOrderId')::uuid,p_actor,receiver,btrim(p_payload->>'reason'),rid,p_payload) returning * into v;
  for line in select * from jsonb_array_elements(p_payload->'lines') loop
   if coalesce(line->>'quantity','') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,6})?$' then raise exception 'invalid_quantity'; end if;
   q := (line->>'quantity')::numeric;
   if q<=0 then raise exception 'invalid_quantity'; end if;
   select * into prod from canonical.products where id=(line->>'productId')::uuid and organization_id=p_org and is_active and validation_status='valid' and nullif(btrim(unit),'') is not null;
   if not found then raise exception 'invalid_product'; end if;
   insert into public.warehouse_consumption_voucher_lines(voucher_id,canonical_product_id,product_code,product_name,unit,quantity)
    values(v.id,prod.id,prod.product_code,prod.name,prod.unit,q);
  end loop;
 else
  select work_order_id into v_parent_id
  from public.warehouse_consumption_vouchers
  where organization_id=p_org and id=(p_payload->>'voucherId')::uuid;
  if not found then raise exception 'voucher_not_found'; end if;
  perform 1 from public.maintenance_work_orders
  where organization_id=p_org and id=v_parent_id
  for update;
  if not found then raise exception 'invalid_work_order'; end if;
  select * into v from public.warehouse_consumption_vouchers
  where organization_id=p_org and id=(p_payload->>'voucherId')::uuid
    and work_order_id=v_parent_id
  for update;
  if not found then raise exception 'voucher_not_found'; end if;
  -- QR grants no permission. Capability and actor are always checked again.
  if p_action in ('approve','reject') and (not a.can_approve or v.requested_by=p_actor) then raise exception 'not_authorized'; end if;
  if p_action='deliver' and (not a.can_deliver or v.requested_by=p_actor) then raise exception 'not_authorized'; end if;
  if p_action='cancel' and v.requested_by<>p_actor and not a.can_approve then raise exception 'not_authorized'; end if;
  if p_action not in ('approve','reject','deliver','cancel') then raise exception 'invalid_action'; end if;
  select * into previous from public.warehouse_consumption_voucher_events where organization_id=p_org and actor_id=p_actor and request_id=rid;
  if found then
   if previous.voucher_id<>v.id or previous.action<>p_action or previous.payload<>p_payload then raise exception 'idempotency_conflict'; end if;
   return to_jsonb(v);
  end if;
  if p_action='cancel' then
   if v.status not in ('pending','approved') or exists(select 1 from public.warehouse_consumption_voucher_lines where voucher_id=v.id and delivered>0) then raise exception 'invalid_state'; end if;
   update public.warehouse_consumption_vouchers set status='cancelled' where id=v.id returning * into v;
  else
   if v.expires_at<=now() then raise exception 'voucher_expired'; end if;
   if extract(isodow from now() at time zone 'America/Santiago') in (6,7) and not cfg.weekend_authorizations then raise exception 'weekend_policy_pending'; end if;
   if p_action in ('approve','reject') then
    if v.status<>'pending' then raise exception 'invalid_state'; end if;
    if length(btrim(coalesce(p_payload->>'reason',''))) not between 3 and 500 then raise exception 'reason_required'; end if;
    update public.warehouse_consumption_vouchers set status=case when p_action='approve' then 'approved' else 'rejected' end,decided_by=p_actor,decided_at=now(),decision_reason=btrim(p_payload->>'reason') where id=v.id returning * into v;
   else
    if not cfg.deliveries_enabled then raise exception 'delivery_activation_pending'; end if;
    if not exists(select 1 from public.maintenance_work_orders where id=v.work_order_id and organization_id=p_org and created_by is not null and status not in ('completed','cancelled','closed')) then raise exception 'invalid_work_order'; end if;
    if v.status<>'approved' or v.qr_reference::text is distinct from p_payload->>'qrReference' then raise exception 'invalid_qr_or_state'; end if;
    if (p_payload->>'physicalConfirmed') is distinct from 'true' or (p_payload->>'receiverId') is distinct from v.receiver_id::text then raise exception 'physical_confirmation_required'; end if;
    if not exists(select 1 from public.profiles where id=v.receiver_id and organization_id=p_org and status='active') then raise exception 'invalid_receiver'; end if;
    select * into ln from public.warehouse_consumption_voucher_lines where voucher_id=v.id and id=(p_payload->>'lineId')::uuid for update;
    if not found then raise exception 'line_not_found'; end if;
    if coalesce(p_payload->>'quantity','') !~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,6})?$' then raise exception 'invalid_quantity'; end if;
    q := (p_payload->>'quantity')::numeric;
    if q<=0 or q>ln.quantity-ln.delivered then raise exception 'exceeds_voucher'; end if;
    if not exists(select 1 from canonical.products where id=ln.canonical_product_id and organization_id=p_org and is_active and validation_status='valid' and unit=ln.unit) then raise exception 'invalid_product'; end if;
    
    select array_agg(id) into ids
      from public.warehouse_stock
      where organization_id=p_org and warehouse_id=v.warehouse_id and canonical_product_id=ln.canonical_product_id;
    v_stock_id := null;
    if coalesce(cardinality(ids),0)=1 then
      v_stock_id := ids[1];
      select * into st from public.warehouse_stock where id=v_stock_id and organization_id=p_org for update;
    end if;
    select coalesce(max(reconciliation_state),'missing_source')
      into source_state
      from public.bodega_inventory_operational_service_v1
      where organization_id=p_org and canonical_product_id=ln.canonical_product_id;
    is_stock_reconciled := v_stock_id is not null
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
    if not is_stock_reconciled then
      if v_stock_id is null then
        reconciliation_reason := 'missing_or_ambiguous_warehouse_position';
      elsif source_state <> 'aligned' then
        reconciliation_reason := 'laudus_motil_stock_mismatch';
      else
        reconciliation_reason := 'physical_count_not_approved';
      end if;
    end if;
    if is_stock_reconciled then
      if st.quantity_on_hand is null or st.quantity_reserved is null or st.quantity_reserved<0 or st.quantity_on_hand-st.quantity_reserved<q then
        raise exception 'insufficient_available';
      end if;
      select l.auth_user_id into auth_actor from public.auth_profile_identity_links l where l.profile_id=p_actor limit 1;
      if auth_actor is null and exists(select 1 from auth.users where id=p_actor) then auth_actor:=p_actor; end if;
      update public.warehouse_stock set quantity_on_hand=quantity_on_hand-q,updated_at=now() where id=st.id;
      insert into public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,work_order_id,canonical_product_id)
       values(p_org,st.id,'issue',q,'warehouse_consumption_voucher',v.id,auth_actor,v.reason,v.work_order_id,ln.canonical_product_id) returning id into movement_id;
    else
      if coalesce(p_payload->>'unreconciledStockConfirmed','false') <> 'true' then
        raise exception 'stock_reconciliation_ack_required';
      end if;
      insert into public.warehouse_voucher_stock_reconciliation_queue(
        organization_id,voucher_id,voucher_line_id,stock_id,warehouse_id,
        canonical_product_id,quantity,unit,source_reconciliation_state,
        reconciliation_reason,created_by,request_id
      ) values (
        p_org,v.id,ln.id,v_stock_id,v.warehouse_id,ln.canonical_product_id,
        q,ln.unit,source_state,reconciliation_reason,p_actor,rid
      );
      movement_id := null;
    end if;

    update public.warehouse_consumption_voucher_lines set delivered=delivered+q where id=ln.id;
    if not exists(select 1 from public.warehouse_consumption_voucher_lines where voucher_id=v.id and delivered<quantity) then
     update public.warehouse_consumption_vouchers set status='delivered' where id=v.id returning * into v;
    end if;
   end if;
  end if;
 end if;
 insert into public.warehouse_consumption_voucher_events(organization_id,voucher_id,actor_id,action,request_id,payload,stock_movement_id)
 values(p_org,v.id,p_actor,p_action,rid,p_payload,movement_id);
 result := to_jsonb(v);
 return result;
end $function$;

CREATE OR REPLACE FUNCTION public.refresh_work_order_supply_need(p_work_order_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $function$
declare
  v_wo public.maintenance_work_orders%rowtype;
  v_need_id uuid;
  v_shortage_count integer;
  v_covered_count integer;
  v_existing_status text;
begin
  select * into v_wo
  from public.maintenance_work_orders
  where id = p_work_order_id
  for update;

  if not found then raise exception 'Orden de trabajo no encontrada'; end if;

  if not exists (
    select 1 from public.user_roles
    where user_id = public.current_application_user_id()
      and organization_id = v_wo.organization_id
  ) then
    raise exception 'Sin acceso a la organización';
  end if;

  if v_wo.status not in ('completed','cancelled','closed') then
    perform public.reserve_available_materials_to_work_order_v1(v_wo.organization_id, p_work_order_id);
  end if;

  update public.work_order_material_requirements r
  set quantity_available =
        coalesce((
          select sum(greatest(coalesce(wp.quantity_reserved,0),0))
          from public.work_order_parts wp
          where wp.organization_id = r.organization_id
            and wp.work_order_id = r.work_order_id
            and wp.canonical_product_id = r.canonical_product_id
            and wp.status = 'reserved'
        ),0)
        + coalesce((
          select sum(greatest(coalesce(wp.quantity_issued,0) - coalesce(wp.quantity_returned,0),0))
          from public.work_order_parts wp
          where wp.organization_id = r.organization_id
            and wp.work_order_id = r.work_order_id
            and wp.canonical_product_id = r.canonical_product_id
            and wp.status <> 'cancelled'
        ),0),
      status = case
        when r.status = 'cancelled' then 'cancelled'
        when (
          coalesce((select sum(greatest(coalesce(wp.quantity_reserved,0),0)) from public.work_order_parts wp where wp.organization_id=r.organization_id and wp.work_order_id=r.work_order_id and wp.canonical_product_id=r.canonical_product_id and wp.status='reserved'),0)
          + coalesce((select sum(greatest(coalesce(wp.quantity_issued,0)-coalesce(wp.quantity_returned,0),0)) from public.work_order_parts wp where wp.organization_id=r.organization_id and wp.work_order_id=r.work_order_id and wp.canonical_product_id=r.canonical_product_id and wp.status<>'cancelled'),0)
        ) >= r.quantity_required then 'covered'
        else 'procurement_needed'
      end,
      updated_at = now()
  where r.work_order_id = p_work_order_id;

  select count(*) into v_shortage_count
  from public.work_order_material_requirements
  where work_order_id = p_work_order_id
    and quantity_shortage > 0
    and status <> 'cancelled';

  select count(*) into v_covered_count
  from public.work_order_material_requirements
  where work_order_id = p_work_order_id
    and quantity_shortage = 0
    and status <> 'cancelled';

  select status into v_existing_status
  from public.work_order_supply_needs
  where work_order_id = p_work_order_id;

  insert into public.work_order_supply_needs(
    organization_id,work_order_id,canonical_asset_id,status,priority,required_date,created_by
  ) values (
    v_wo.organization_id,v_wo.id,v_wo.canonical_asset_id,
    case when v_shortage_count=0 then 'covered' when v_covered_count>0 then 'partially_covered' else 'open' end,
    coalesce(v_wo.priority,'medium'),v_wo.scheduled_date,public.current_application_user_id()
  )
  on conflict (work_order_id) do update set
    canonical_asset_id=excluded.canonical_asset_id,
    status=case
      when v_shortage_count=0 then 'covered'
      when public.work_order_supply_needs.status in ('sent_to_procurement','partially_covered') and v_covered_count>0 then 'partially_covered'
      when public.work_order_supply_needs.status='sent_to_procurement' then 'sent_to_procurement'
      when v_covered_count>0 then 'partially_covered'
      else 'open'
    end,
    priority=excluded.priority,
    required_date=excluded.required_date,
    updated_at=now()
  returning id into v_need_id;

  insert into public.work_order_events(
    organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload
  ) values (
    v_wo.organization_id,v_wo.id,v_wo.canonical_asset_id,'supply_need_refreshed',public.current_application_user_id(),
    'work_order_supply_needs',v_need_id::text,
    case when v_shortage_count=0 then 'Los materiales requeridos están reservados o entregados' when v_covered_count>0 then 'La OT quedó parcialmente cubierta; aún existen faltantes' else 'Se detectaron faltantes de materiales' end,
    jsonb_build_object('shortage_lines',v_shortage_count,'covered_lines',v_covered_count,'previous_status',v_existing_status,'coverage_basis','reserved_or_issued')
  );

  return v_need_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.release_work_order_material_reservations_v1(p_organization_id uuid, p_work_order_id uuid, p_canonical_product_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $function$
declare
  v_part record;
  v_count integer := 0;
begin
  perform 1 from public.maintenance_work_orders w
  where w.id = p_work_order_id and w.organization_id = p_organization_id
  for update;
  if not found then
    raise exception 'OT no encontrada en la organización';
  end if;

  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = public.current_application_user_id()
      and ur.organization_id = p_organization_id
  ) then
    raise exception 'Sin acceso a la organización';
  end if;

  for v_part in
    select wp.id, wp.warehouse_stock_id, wp.quantity_reserved
    from public.work_order_parts wp
    where wp.organization_id = p_organization_id
      and wp.work_order_id = p_work_order_id
      and wp.status = 'reserved'
      and wp.quantity_reserved > 0
      and (p_canonical_product_id is null or wp.canonical_product_id = p_canonical_product_id)
    order by wp.created_at, wp.id
    for update
  loop
    if v_part.warehouse_stock_id is not null then
      update public.warehouse_stock ws
      set quantity_reserved = greatest(coalesce(ws.quantity_reserved,0) - v_part.quantity_reserved, 0),
          updated_at = now()
      where ws.id = v_part.warehouse_stock_id
        and ws.organization_id = p_organization_id;
    end if;

    update public.work_order_parts
    set quantity_reserved = 0,
        status = 'cancelled',
        updated_at = now()
    where id = v_part.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;
