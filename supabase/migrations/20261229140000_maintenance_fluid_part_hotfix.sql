CREATE OR REPLACE FUNCTION public.motil_record_fluid_usage_v2(p_org uuid,p_ot uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $usage$
#variable_conflict use_variable
DECLARE authz jsonb; a uuid; w public.maintenance_work_orders%ROWTYPE; u public.maintenance_fluid_usage_records%ROWTYPE; v public.maintenance_waste_records%ROWTYPE;
 product record; product_count integer; asset uuid; product_id uuid; liters numeric; recovered numeric; units numeric; price numeric; total numeric;
 fname text; wcode text; iunit text; wastecode text; wastename text; coststate text:='unavailable'; now_at timestamptz;
BEGIN
 authz:=public.motil_lock_work_order_actor_preview_v1(p_org,p_ot,false,false);
 a:=(authz->>'actor')::uuid; SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot;
 IF p_input IS NULL OR jsonb_typeof(p_input)<>'object' THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE k NOT IN ('quantity_liters','recovered_waste_liters','linked_waste_code','fluid_name','canonical_product_id','inventory_units_used','warehouse_code','notes','waste_storage_location','waste_notes')) THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 BEGIN
   liters:=nullif(btrim(p_input->>'quantity_liters'),'')::numeric;
   recovered:=nullif(btrim(p_input->>'recovered_waste_liters'),'')::numeric;
   units:=nullif(btrim(p_input->>'inventory_units_used'),'')::numeric;
   product_id:=nullif(btrim(p_input->>'canonical_product_id'),'')::uuid;
 EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END;
 IF liters IS NULL OR liters<=0 OR liters::text IN ('NaN','Infinity','-Infinity') OR
    (recovered IS NOT NULL AND (recovered<=0 OR recovered::text IN ('NaN','Infinity','-Infinity'))) OR
    (units IS NOT NULL AND (units<=0 OR units::text IN ('NaN','Infinity','-Infinity'))) THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 asset:=coalesce(w.canonical_asset_id,w.asset_id); IF asset IS NULL THEN RAISE EXCEPTION 'CLOSE_ASSET_REQUIRED' USING ERRCODE='55000'; END IF;
 fname:=nullif(btrim(p_input->>'fluid_name'),''); wcode:=nullif(btrim(p_input->>'warehouse_code'),'');
 IF product_id IS NOT NULL THEN
   SELECT count(*) INTO product_count FROM public.inventory_intelligence_position_v1 i WHERE i.organization_id=p_org AND i.product_id=product_id AND i.family='Lubricante' AND (wcode IS NULL OR i.warehouse_code=wcode);
   IF product_count<>1 THEN RAISE EXCEPTION 'CLOSE_LUBRICANT_POSITION_UNCONFIRMED' USING ERRCODE='55000'; END IF;
   SELECT i.product_name,i.unit,i.unit_cost,i.warehouse_code INTO STRICT product FROM public.inventory_intelligence_position_v1 i WHERE i.organization_id=p_org AND i.product_id=product_id AND i.family='Lubricante' AND (wcode IS NULL OR i.warehouse_code=wcode);
   fname:=coalesce(product.product_name,fname); iunit:=product.unit; price:=product.unit_cost; wcode:=product.warehouse_code;
   IF price IS NOT NULL AND (price<0 OR price::text IN ('NaN','Infinity','-Infinity')) THEN RAISE EXCEPTION 'CLOSE_LUBRICANT_COST_INVALID' USING ERRCODE='55000'; END IF;
   IF price IS NOT NULL AND lower(coalesce(iunit,'')) LIKE '%litro%' THEN total:=liters*price;coststate:='derived';
   ELSIF price IS NOT NULL AND units IS NOT NULL THEN total:=units*price;coststate:='derived'; END IF;
 END IF;
 IF fname IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 wastecode:=coalesce(nullif(btrim(p_input->>'linked_waste_code'),''),'used_oil');
 wastename:=CASE wastecode WHEN 'used_oil' THEN 'Aceite usado' WHEN 'hydraulic_fluid' THEN 'Fluido hidráulico usado' WHEN 'coolant' THEN 'Refrigerante / anticongelante usado' WHEN 'brake_fluid' THEN 'Líquido de frenos usado' END;
 IF recovered IS NOT NULL AND wastename IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 now_at:=clock_timestamp();
 INSERT INTO public.maintenance_fluid_usage_records(organization_id,work_order_id,canonical_asset_id,canonical_product_id,fluid_name,quantity_liters,inventory_units_used,inventory_unit,unit_cost_snapshot,total_cost,cost_state,source_type,warehouse_code,validation_status,notes,created_by,used_at,created_at,updated_at)
 VALUES(p_org,p_ot,asset,product_id,fname,liters,units,iunit,price,total,coststate,'manual',wcode,'reported',nullif(btrim(p_input->>'notes'),''),a,now_at,now_at,now_at) RETURNING * INTO u;
 IF recovered IS NOT NULL THEN
   INSERT INTO public.maintenance_waste_records(organization_id,work_order_id,canonical_asset_id,waste_code,waste_name,classification,quantity,unit,storage_location,notes,status,created_by,updated_by,generated_at,created_at,updated_at)
   VALUES(p_org,p_ot,asset,wastecode,wastename,'to_classify',recovered,'L',nullif(btrim(p_input->>'waste_storage_location'),''),nullif(btrim(p_input->>'waste_notes'),''),'generated',a,a,now_at,now_at,now_at) RETURNING * INTO v;
   INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
   VALUES(p_org,p_ot,asset,'waste_generated',now_at,a,'maintenance_waste_records',v.id::text,'Residuo líquido vinculado al uso de fluido',jsonb_build_object('source_fluid_usage_id',u.id,'waste_code',wastecode,'quantity',recovered,'unit','L'));
 END IF;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,asset,'fluid_usage_reported',now_at,a,'maintenance_fluid_usage_records',u.id::text,'Uso de fluido registrado',jsonb_build_object('fluid_name',fname,'quantity_liters',liters,'cost_state',coststate));
 RETURN jsonb_build_object('data',to_jsonb(u)||jsonb_build_object('linked_waste',CASE WHEN v.id IS NOT NULL THEN to_jsonb(v) ELSE NULL END),'linkedWasteCreated',v.id IS NOT NULL,'inventoryMutated',false,'note','El registro no descuenta stock de Bodega; la conciliación se gestiona por separado.');
END;$usage$;

REVOKE ALL ON FUNCTION public.motil_record_fluid_usage_v2(uuid, uuid, jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_record_fluid_usage_v2(uuid, uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.install_work_order_part(p_organization_id uuid, p_work_order_part_id uuid, p_quantity integer, p_actor_id uuid DEFAULT NULL::uuid, p_actor_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS work_order_parts LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'canonical'
AS $function$
declare v_part public.work_order_parts; v_available integer;
begin
  if p_quantity <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;
  select * into v_part from public.work_order_parts where id = p_work_order_part_id and organization_id = p_organization_id for update;
  if not found then raise exception 'Repuesto de OT no encontrado'; end if;
  v_available := coalesce(v_part.quantity_issued,0) - coalesce(v_part.quantity_installed,0) - coalesce(v_part.quantity_returned,0);
  if p_quantity > v_available then raise exception 'Cantidad superior a la disponible para instalar: %', v_available; end if;
  update public.work_order_parts
  set quantity_installed = coalesce(quantity_installed,0) + p_quantity,
      status = case when coalesce(quantity_installed,0) + p_quantity = coalesce(quantity_issued,0) - coalesce(quantity_returned,0) then 'installed' else 'issued' end,
      installed_at = now(), installed_by = p_actor_id,
      notes = coalesce(p_notes, notes), updated_at = now()
  where id = p_work_order_part_id returning * into v_part;
  insert into public.work_order_events(organization_id, work_order_id, canonical_asset_id, event_type, event_at, actor_id, actor_name, source_table, source_record_id, summary, payload)
  values (p_organization_id, v_part.work_order_id, v_part.canonical_asset_id, 'part_installed', now(), p_actor_id, p_actor_name, 'work_order_parts', v_part.id::text, 'Repuesto instalado en el activo', jsonb_build_object('quantity',p_quantity,'product_id',v_part.canonical_product_id,'unit_cost',v_part.unit_cost));
  return v_part;
end;
$function$;

CREATE OR REPLACE FUNCTION public.return_work_order_part(p_organization_id uuid, p_work_order_part_id uuid, p_quantity integer, p_actor_id uuid DEFAULT NULL::uuid, p_actor_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS work_order_parts LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'canonical'
AS $function$
declare v_part public.work_order_parts; v_available integer; v_movement_id uuid;
begin
  if p_quantity <= 0 then raise exception 'La cantidad debe ser mayor que cero'; end if;
  select * into v_part from public.work_order_parts where id = p_work_order_part_id and organization_id = p_organization_id for update;
  if not found then raise exception 'Repuesto de OT no encontrado'; end if;
  v_available := coalesce(v_part.quantity_issued,0) - coalesce(v_part.quantity_installed,0) - coalesce(v_part.quantity_returned,0);
  if p_quantity > v_available then raise exception 'Cantidad superior a la disponible para devolver: %', v_available; end if;
  update public.warehouse_stock set quantity_on_hand = coalesce(quantity_on_hand,0) + p_quantity, updated_at = now() where id = v_part.warehouse_stock_id and organization_id = p_organization_id;
  if not found then raise exception 'Stock de bodega no encontrado'; end if;
  insert into public.stock_movements(organization_id, stock_id, movement_type, quantity, reference_doc, reference_id, performed_by, reason, notes, work_order_id, canonical_asset_id, canonical_product_id, unit_cost, total_cost, created_at)
  values (p_organization_id, v_part.warehouse_stock_id, 'work_order_return', p_quantity, 'maintenance_work_order', v_part.work_order_id, p_actor_id, 'Devolución desde OT', p_notes, v_part.work_order_id, v_part.canonical_asset_id, v_part.canonical_product_id, v_part.unit_cost, p_quantity * coalesce(v_part.unit_cost,0), now())
  returning id into v_movement_id;
  update public.work_order_parts
  set quantity_returned = coalesce(quantity_returned,0) + p_quantity,
      status = case when coalesce(quantity_installed,0) + coalesce(quantity_returned,0) + p_quantity = coalesce(quantity_issued,0) then case when coalesce(quantity_installed,0)>0 then 'installed' else 'returned' end else 'partially_returned' end,
      notes = coalesce(p_notes, notes), updated_at = now()
  where id = p_work_order_part_id returning * into v_part;
  insert into public.work_order_events(organization_id, work_order_id, canonical_asset_id, event_type, event_at, actor_id, actor_name, source_table, source_record_id, summary, payload)
  values (p_organization_id, v_part.work_order_id, v_part.canonical_asset_id, 'part_returned', now(), p_actor_id, p_actor_name, 'stock_movements', v_movement_id::text, 'Repuesto devuelto a bodega', jsonb_build_object('quantity',p_quantity,'product_id',v_part.canonical_product_id));
  return v_part;
end;
$function$;
