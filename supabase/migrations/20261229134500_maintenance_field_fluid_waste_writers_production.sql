CREATE OR REPLACE FUNCTION public.motil_lock_work_order_actor_preview_v1(
 p_org uuid,p_ot uuid,p_allow_delegate boolean,p_allow_post_close boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $actor$
DECLARE w public.maintenance_work_orders%ROWTYPE; a uuid; r text; people_ids uuid[]; assigned boolean; grant_start timestamptz; grant_end timestamptz; delegated boolean:=false;
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT p.role INTO r FROM public.profiles p WHERE p.id=a AND p.organization_id=p_org AND lower(coalesce(p.status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT array_agg(p.id) INTO people_ids FROM (SELECT pe.id FROM public.people pe
   WHERE pe.organization_id=p_org AND pe.employment_status='active'
     AND (pe.profile_id=a OR pe.profile_id IN (SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a))
   ORDER BY pe.id LIMIT 2 FOR SHARE) p;
 IF coalesce(cardinality(people_ids),0)<>1 THEN RAISE EXCEPTION 'CLOSE_IDENTITY_UNCONFIRMED' USING ERRCODE='42501'; END IF;
 assigned:=w.assigned_person_id IS NOT NULL AND w.assigned_person_id=people_ids[1];
 IF NOT assigned AND p_allow_delegate AND w.status='in_progress' THEN
   IF r='tecnico' THEN SELECT d.authorized_at,d.expires_at INTO grant_start,grant_end FROM public.work_order_close_technician_handoffs d
     WHERE d.organization_id=p_org AND d.work_order_id=p_ot AND d.technician_profile_id=a FOR SHARE;
   ELSIF r='jefe_mantencion' THEN SELECT d.authorized_at,d.expires_at INTO grant_start,grant_end FROM public.work_order_close_delegations d
     WHERE d.organization_id=p_org AND d.work_order_id=p_ot AND d.supervisor_profile_id=a FOR SHARE;
   END IF;
   delegated:=grant_start IS NOT NULL AND grant_end IS NOT NULL AND grant_start<=clock_timestamp() AND clock_timestamp()<grant_end;
 END IF;
 IF NOT assigned AND NOT delegated THEN RAISE EXCEPTION 'CLOSE_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 IF coalesce(w.status,'') NOT IN ('open','assigned','pending','planned','in_progress','paused')
     AND NOT (p_allow_post_close AND assigned AND w.status IN ('completed','closed')) THEN
   RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000';
 END IF;
 RETURN jsonb_build_object('actor',a,'role',r,'assigned',assigned,'delegated',delegated,'status',w.status);
END;$actor$;

REVOKE ALL ON FUNCTION public.motil_lock_work_order_actor_preview_v1(uuid, uuid, boolean, boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_lock_work_order_actor_preview_v1(uuid, uuid, boolean, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1(p_org uuid,p_ot uuid,p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $site$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; cargo_name text; site text; ids uuid[];
BEGIN
 IF p_actor IS NULL OR public.current_application_user_id() IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE organization_id=p_org AND id=p_actor FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF p.cargo_id IS NULL THEN RETURN; END IF;
 SELECT lower(btrim(c.name)) INTO cargo_name FROM public.cargos c WHERE c.id=p.cargo_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 site:=CASE cargo_name WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
 IF site IS NULL THEN RETURN; END IF;
 -- Match resolveWorkshopHeadScope: direct active profile-person link, never
 -- organization-wide ED for a workshop head or an unclassified OT.
 SELECT array_agg(q.id) INTO ids FROM (SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.profile_id=p_actor AND pe.employment_status='active' ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 IF lower(coalesce(p.status,''))<>'active' OR coalesce(cardinality(ids),0)<>1 OR
    (CASE WHEN coalesce(w.workshop_site,'')<>'' THEN w.workshop_site IS DISTINCT FROM site ELSE w.assigned_person_id IS DISTINCT FROM ids[1] END)
 THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
END;$site$;

REVOKE ALL ON FUNCTION public.motil_assert_workshop_scope_preview_v1(uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_assert_workshop_scope_preview_v1(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_fluid_signature_v2(p_org uuid,p_ot uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $sig$
 SELECT jsonb_build_object(
 'usages',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'asset',u.canonical_asset_id,'product',u.canonical_product_id,'fluid',u.fluid_name,'liters',u.quantity_liters,'created_at',u.created_at,'updated_at',u.updated_at) ORDER BY u.id)
   FROM public.maintenance_fluid_usage_records u WHERE u.organization_id=p_org AND u.work_order_id=p_ot),'[]'::jsonb),
 'waste',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'asset',w.canonical_asset_id,'code',w.waste_code,'quantity',w.quantity,'unit',w.unit) ORDER BY w.id)
   FROM public.maintenance_waste_records w WHERE w.organization_id=p_org AND w.work_order_id=p_ot),'[]'::jsonb),
 'links',coalesce((SELECT jsonb_agg(jsonb_build_object('event',e.id,'usage',u.id,'waste',w.id) ORDER BY e.id)
   FROM public.work_order_events e JOIN public.maintenance_fluid_usage_records u ON u.id::text=e.payload->>'source_fluid_usage_id' AND u.organization_id=e.organization_id AND u.work_order_id=e.work_order_id
   JOIN public.maintenance_waste_records w ON w.id::text=e.source_record_id AND w.organization_id=e.organization_id AND w.work_order_id=e.work_order_id
   WHERE e.organization_id=p_org AND e.work_order_id=p_ot AND e.event_type='waste_generated' AND e.source_table='maintenance_waste_records'),'[]'::jsonb));
$sig$;

REVOKE ALL ON FUNCTION public.motil_fluid_signature_v2(uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_fluid_signature_v2(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_record_fluid_usage_v2(p_org uuid,p_ot uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $usage$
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

CREATE OR REPLACE FUNCTION public.motil_declare_fluid_closure_v2(p_org uuid,p_ot uuid,p_fluids_used boolean,p_waste_status text,p_note text,p_post_close_correction boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $decl$
DECLARE authz jsonb; a uuid; w public.maintenance_work_orders%ROWTYPE; sig jsonb; usage_count integer; linked_count integer; payload jsonb; event public.work_order_events%ROWTYPE; postclose boolean;
BEGIN
 IF p_fluids_used IS NULL OR p_waste_status IS NULL OR p_waste_status NOT IN ('linked','none_recovered','not_applicable') OR p_post_close_correction IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 authz:=public.motil_lock_work_order_actor_preview_v1(p_org,p_ot,true,p_post_close_correction);
 a:=(authz->>'actor')::uuid; SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot;
 postclose:=w.status IN ('completed','closed');
 IF (postclose AND NOT p_post_close_correction) OR (NOT postclose AND p_post_close_correction) THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 sig:=public.motil_fluid_signature_v2(p_org,p_ot);
 usage_count:=jsonb_array_length(sig->'usages');
 SELECT count(DISTINCT link->>'usage') INTO linked_count FROM jsonb_array_elements(sig->'links') AS link;
 IF p_fluids_used IS DISTINCT FROM (usage_count>0) OR
    (NOT p_fluids_used AND p_waste_status<>'not_applicable') OR
    (p_fluids_used AND p_waste_status='not_applicable') OR
    (p_waste_status='linked' AND linked_count<1) OR (p_waste_status='none_recovered' AND linked_count<>0)
 THEN RAISE EXCEPTION 'CLOSE_WASTE_DECLARATION_INVALID' USING ERRCODE='55000'; END IF;
 payload:=jsonb_build_object('fluids_used',p_fluids_used,'waste_status',p_waste_status,'fluid_usage_count',usage_count,'linked_waste_count',linked_count,'note',nullif(btrim(p_note),''),'declared_by_assigned_executor',(authz->>'assigned')::boolean,'declaration_version','v2','declaration_post_close',postclose,'evidence_signature',sig);
 IF (authz->>'delegated')::boolean THEN
   payload:=payload||CASE WHEN authz->>'role'='tecnico' THEN jsonb_build_object('declared_by_closure_technician',true,'declaration_authority','technician_per_order') ELSE jsonb_build_object('declared_by_closure_supervisor',true,'declaration_authority','supervisor_per_order') END;
 END IF;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'fluid_closure_declared',clock_timestamp(),a,'maintenance_fluid_usage_records',p_ot::text,CASE WHEN postclose THEN 'Declaración posterior al cierre' ELSE 'Confirmación de fluidos y residuos para cierre' END,payload) RETURNING * INTO event;
 RETURN jsonb_build_object('declaration',to_jsonb(event))||payload;
END;$decl$;

REVOKE ALL ON FUNCTION public.motil_declare_fluid_closure_v2(uuid, uuid, boolean, text, text, boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_declare_fluid_closure_v2(uuid, uuid, boolean, text, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_lock_waste_actor_preview_v1(p_org uuid,p_ot uuid,p_mode text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $actor$
DECLARE w public.maintenance_work_orders%ROWTYPE; a uuid; r text; v_cargo_id uuid; cargo_name text; site text; people_ids uuid[]; exact_people uuid[]; assigned boolean; elevated boolean; delegated boolean:=false; grant_start timestamptz; grant_end timestamptz;
BEGIN
 IF p_mode NOT IN ('generate','logistics') OR p_mode IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT lower(p.role),p.cargo_id INTO r,v_cargo_id FROM public.profiles p
 WHERE p.id=a AND p.organization_id=p_org AND lower(coalesce(p.status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL OR r IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT c.name INTO cargo_name FROM public.cargos c WHERE c.id=v_cargo_id FOR SHARE;
 SELECT array_agg(p.id) INTO people_ids FROM (SELECT pe.id FROM public.people pe
   WHERE pe.organization_id=p_org AND pe.employment_status='active'
     AND (pe.profile_id=a OR pe.profile_id IN (SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a))
   ORDER BY pe.id LIMIT 2 FOR SHARE) p;
 assigned:=coalesce(cardinality(people_ids),0)=1 AND w.assigned_person_id IS NOT NULL AND w.assigned_person_id=people_ids[1];
 -- Match module-access: non-technician ED or admin bypass, not mere org membership.
 elevated:=r<>'tecnico' AND (r IN ('admin','superadmin','super_admin') OR
   (cargo_name IS NOT NULL AND EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=v_cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED' FOR SHARE)));
 site:=CASE lower(btrim(cargo_name)) WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' ELSE NULL END;
 IF site IS NOT NULL THEN
   SELECT array_agg(p.id) INTO exact_people FROM (SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.profile_id=a AND pe.employment_status='active' ORDER BY pe.id LIMIT 2 FOR SHARE) p;
   IF coalesce(cardinality(exact_people),0)<>1 OR (CASE WHEN w.workshop_site IS NOT NULL THEN w.workshop_site=site ELSE w.assigned_person_id=exact_people[1] END) IS DISTINCT FROM true THEN
     RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501';
   END IF;
 END IF;
 -- Handoff grants add-only to the named active technician, in progress only.
 IF NOT assigned AND NOT elevated AND p_mode='generate' AND r='tecnico' AND w.status='in_progress' AND coalesce(cardinality(people_ids),0)=1 THEN
   SELECT d.authorized_at,d.expires_at INTO grant_start,grant_end FROM public.work_order_close_technician_handoffs d
   WHERE d.organization_id=p_org AND d.work_order_id=p_ot AND d.technician_profile_id=a FOR SHARE;
   delegated:=grant_start IS NOT NULL AND grant_end IS NOT NULL AND grant_start<=clock_timestamp() AND clock_timestamp()<grant_end;
 END IF;
 IF NOT (assigned OR elevated OR delegated) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF coalesce(w.status,'') NOT IN ('open','assigned','pending','planned','in_progress','paused')
    AND NOT (p_mode='logistics' AND (assigned OR elevated) AND w.status IN ('completed','closed')) THEN
   RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000';
 END IF;
 RETURN a;
END;$actor$;

REVOKE ALL ON FUNCTION public.motil_lock_waste_actor_preview_v1(uuid, uuid, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_lock_waste_actor_preview_v1(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_record_standalone_waste_v2(p_org uuid,p_ot uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $gen$
DECLARE a uuid; w public.maintenance_work_orders%ROWTYPE; row_w public.maintenance_waste_records%ROWTYPE; code text; name text; classification text; unit text; qty numeric; stamp timestamptz;
BEGIN
 a:=public.motil_lock_waste_actor_preview_v1(p_org,p_ot,'generate');
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot;
 IF p_input IS NULL OR jsonb_typeof(p_input)<>'object' THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE k NOT IN ('waste_code','waste_name','classification','quantity','unit','container_code','storage_location','notes')) THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 code:=btrim(p_input->>'waste_code');name:=nullif(btrim(p_input->>'waste_name'),'');classification:=coalesce(nullif(btrim(p_input->>'classification'),''),'to_classify');unit:=btrim(p_input->>'unit');
 BEGIN qty:=nullif(btrim(p_input->>'quantity'),'')::numeric; EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END;
 IF code IS NULL OR code NOT IN ('used_oil','hydraulic_fluid','coolant','brake_fluid','contaminated_fuel','used_filter','contaminated_absorbent','battery','tire','contaminated_container','scrap_metal','common_waste','other') OR name IS NULL OR classification NOT IN ('hazardous','non_hazardous','to_classify') OR unit IS NULL OR unit NOT IN ('L','kg','unit') OR qty IS NULL OR qty<=0 OR qty::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 stamp:=clock_timestamp();
 INSERT INTO public.maintenance_waste_records(organization_id,work_order_id,canonical_asset_id,waste_code,waste_name,classification,quantity,unit,container_code,storage_location,notes,status,created_by,updated_by,generated_at,created_at,updated_at)
 VALUES(p_org,p_ot,coalesce(w.canonical_asset_id,w.asset_id),code,name,classification,qty,unit,nullif(btrim(p_input->>'container_code'),''),nullif(btrim(p_input->>'storage_location'),''),nullif(btrim(p_input->>'notes'),''),'generated',a,a,stamp,stamp,stamp) RETURNING * INTO row_w;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,row_w.canonical_asset_id,'waste_generated',stamp,a,'maintenance_waste_records',row_w.id::text,'Residuo de mantención registrado',jsonb_build_object('waste_code',code,'quantity',qty,'unit',unit,'classification',classification));
 RETURN jsonb_build_object('data',to_jsonb(row_w),'complianceCertified',false);
END;$gen$;

REVOKE ALL ON FUNCTION public.motil_record_standalone_waste_v2(uuid, uuid, jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_record_standalone_waste_v2(uuid, uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_update_waste_logistics_v2(p_org uuid,p_ot uuid,p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $update$
DECLARE a uuid; row_w public.maintenance_waste_records%ROWTYPE; previous_status text; waste_id uuid; next_status text; storage text; destination text; stamp timestamptz;
BEGIN
 a:=public.motil_lock_waste_actor_preview_v1(p_org,p_ot,'logistics');
 IF p_input IS NULL OR jsonb_typeof(p_input)<>'object' THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_input) k WHERE k NOT IN ('waste_id','status','container_code','storage_location','transporter_name','transporter_identifier','destination_name','transfer_document_ref','notes')) THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 BEGIN waste_id:=nullif(btrim(p_input->>'waste_id'),'')::uuid; EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END;
 next_status:=btrim(p_input->>'status');
 IF waste_id IS NULL OR next_status IS NULL OR next_status NOT IN ('generated','stored','removed','closed') THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO row_w FROM public.maintenance_waste_records WHERE organization_id=p_org AND work_order_id=p_ot AND id=waste_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 previous_status:=row_w.status;
 IF array_position(ARRAY['generated','stored','removed','closed'],previous_status) IS NULL OR array_position(ARRAY['generated','stored','removed','closed'],next_status)<array_position(ARRAY['generated','stored','removed','closed'],previous_status) THEN RAISE EXCEPTION 'CLOSE_WASTE_STATUS_REGRESSION' USING ERRCODE='55000'; END IF;
 storage:=CASE WHEN p_input?'storage_location' THEN nullif(btrim(p_input->>'storage_location'),'') ELSE row_w.storage_location END;
 destination:=CASE WHEN p_input?'destination_name' THEN nullif(btrim(p_input->>'destination_name'),'') ELSE row_w.destination_name END;
 -- Validate final values, including explicit clearing, never substitute stale old values.
 IF next_status IN ('stored','removed','closed') AND nullif(btrim(storage),'') IS NULL THEN RAISE EXCEPTION 'CLOSE_WASTE_STORAGE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF next_status IN ('removed','closed') AND nullif(btrim(destination),'') IS NULL THEN RAISE EXCEPTION 'CLOSE_WASTE_DESTINATION_REQUIRED' USING ERRCODE='22023'; END IF;
 stamp:=clock_timestamp();
 UPDATE public.maintenance_waste_records SET
 status=next_status,updated_by=a,updated_at=stamp,
 container_code=CASE WHEN p_input?'container_code' THEN nullif(btrim(p_input->>'container_code'),'') ELSE row_w.container_code END,
 storage_location=storage,
 transporter_name=CASE WHEN p_input?'transporter_name' THEN nullif(btrim(p_input->>'transporter_name'),'') ELSE row_w.transporter_name END,
 transporter_identifier=CASE WHEN p_input?'transporter_identifier' THEN nullif(btrim(p_input->>'transporter_identifier'),'') ELSE row_w.transporter_identifier END,
 destination_name=destination,
 transfer_document_ref=CASE WHEN p_input?'transfer_document_ref' THEN nullif(btrim(p_input->>'transfer_document_ref'),'') ELSE row_w.transfer_document_ref END,
 notes=CASE WHEN p_input?'notes' THEN nullif(btrim(p_input->>'notes'),'') ELSE row_w.notes END,
 stored_at=CASE WHEN next_status='stored' THEN coalesce(row_w.stored_at,stamp) ELSE row_w.stored_at END,
 removed_at=CASE WHEN next_status='removed' THEN coalesce(row_w.removed_at,stamp) ELSE row_w.removed_at END,
 closed_at=CASE WHEN next_status='closed' THEN coalesce(row_w.closed_at,stamp) ELSE row_w.closed_at END
 WHERE organization_id=p_org AND work_order_id=p_ot AND id=waste_id RETURNING * INTO row_w;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,row_w.canonical_asset_id,CASE WHEN next_status=previous_status OR next_status='generated' THEN 'waste_logistics_updated' ELSE 'waste_'||next_status END,stamp,a,'maintenance_waste_records',waste_id::text,CASE WHEN next_status='closed' THEN 'Gestión de residuo cerrada' ELSE 'Residuo actualizado: '||next_status END,jsonb_build_object('previous_status',previous_status,'status',next_status));
 RETURN jsonb_build_object('data',to_jsonb(row_w),'complianceCertified',false);
END;$update$;

REVOKE ALL ON FUNCTION public.motil_update_waste_logistics_v2(uuid, uuid, jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_update_waste_logistics_v2(uuid, uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_offline_note_preview_ready_v1()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION public.motil_offline_note_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_offline_note_preview_ready_v1() TO service_role;

CREATE OR REPLACE FUNCTION public.motil_append_offline_note_preview_v1(p_org uuid,p_ot uuid,p_operation_id text,p_notes text,p_captured_at text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $note$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; ids uuid[]; existing public.work_order_events%ROWTYPE; matches int; op text; capture timestamptz; new_id bigint;
BEGIN
 IF public.motil_offline_note_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 -- Separate parent lock first; status and authorization are read under the lock.
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT * INTO p FROM public.profiles WHERE id=a AND organization_id=p_org AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);
 SELECT array_agg(q.id) INTO ids FROM(SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.employment_status='active' AND (pe.profile_id=a OR pe.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE)q;
 IF NOT (coalesce(cardinality(ids)=1 AND ids[1]=w.assigned_person_id,false) OR (p.role IS DISTINCT FROM 'tecnico' AND (p.role IN ('admin','superadmin','super_admin') OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')))) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF p_operation_id IS NULL OR p_operation_id!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR nullif(btrim(p_notes),'') IS NULL OR char_length(p_notes)>8000 OR p_captured_at IS NULL OR char_length(p_captured_at)>80 THEN RAISE EXCEPTION 'OFFLINE_NOTE_INVALID' USING ERRCODE='22023'; END IF;
 BEGIN capture:=p_captured_at::timestamptz; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'OFFLINE_NOTE_INVALID' USING ERRCODE='22023'; END;
 IF NOT isfinite(capture) OR capture>now()+interval '5 minutes' OR capture<now()-interval '30 days' THEN RAISE EXCEPTION 'OFFLINE_NOTE_CAPTURE_OUT_OF_RANGE' USING ERRCODE='55000'; END IF;
 op:=lower(p_operation_id);
 SELECT count(*) INTO matches FROM public.work_order_events e WHERE e.organization_id=p_org AND e.source_table='motil_offline_note' AND lower(e.source_record_id)=op;
 IF matches>1 THEN RAISE EXCEPTION 'OFFLINE_NOTE_CONFLICT' USING ERRCODE='55000'; END IF;
 IF matches=1 THEN
  SELECT * INTO existing FROM public.work_order_events e WHERE e.organization_id=p_org AND e.source_table='motil_offline_note' AND lower(e.source_record_id)=op;
  IF existing.work_order_id IS DISTINCT FROM p_ot OR existing.actor_id IS DISTINCT FROM a OR existing.payload->>'notes' IS DISTINCT FROM p_notes OR existing.payload->>'captured_at' IS DISTINCT FROM p_captured_at THEN RAISE EXCEPTION 'OFFLINE_NOTE_CONFLICT' USING ERRCODE='55000'; END IF;
  -- Exact prior receipt only, even if the OT is now terminal. No new evidence is written.
  RETURN jsonb_build_object('ok',true,'duplicate',true,'eventId',existing.id);
 END IF;
 IF lower(coalesce(w.status,'')) NOT IN('open','assigned','pending','planned','in_progress','paused') THEN RAISE EXCEPTION 'OFFLINE_NOTE_ORDER_CLOSED' USING ERRCODE='55000'; END IF;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'offline_field_note',capture,a,coalesce(nullif(trim(p.full_name),''),nullif(trim(p.email),'')),'motil_offline_note',op,'Nota de faena registrada sin conexión',jsonb_build_object('notes',p_notes,'captured_at',p_captured_at,'synchronized_at',now()))
 ON CONFLICT(organization_id,source_record_id) WHERE source_table='motil_offline_note' AND source_record_id IS NOT NULL DO NOTHING RETURNING id INTO new_id;
 IF new_id IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'eventId',new_id); END IF;
 -- Other parent can race for the same operation ID; the actual tenant unique index arbitrates.
 SELECT * INTO existing FROM public.work_order_events e WHERE e.organization_id=p_org AND e.source_table='motil_offline_note' AND e.source_record_id=op;
 IF NOT FOUND OR existing.work_order_id IS DISTINCT FROM p_ot OR existing.actor_id IS DISTINCT FROM a OR existing.payload->>'notes' IS DISTINCT FROM p_notes OR existing.payload->>'captured_at' IS DISTINCT FROM p_captured_at THEN RAISE EXCEPTION 'OFFLINE_NOTE_CONFLICT' USING ERRCODE='55000'; END IF;
 RETURN jsonb_build_object('ok',true,'duplicate',true,'eventId',existing.id);
END;$note$;

REVOKE ALL ON FUNCTION public.motil_append_offline_note_preview_v1(uuid, uuid, text, text, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_append_offline_note_preview_v1(uuid, uuid, text, text, text) TO service_role;
