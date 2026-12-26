-- MB-10 REVIEW ONLY: transactional fluid writers and immutable declaration signature.
-- Requires MB-09 review schema; do not apply production or preview without separate approval.
BEGIN;
-- Deliberately privileged scoped actor lock: delegation tables grant service_role SELECT only;
-- ownership is required for their row-share locks. Never grant this function to clients.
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
REVOKE ALL ON FUNCTION public.motil_lock_work_order_actor_preview_v1(uuid,uuid,boolean,boolean),public.motil_fluid_signature_v2(uuid,uuid),public.motil_record_fluid_usage_v2(uuid,uuid,jsonb),public.motil_declare_fluid_closure_v2(uuid,uuid,boolean,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_lock_work_order_actor_preview_v1(uuid,uuid,boolean,boolean),public.motil_fluid_signature_v2(uuid,uuid),public.motil_record_fluid_usage_v2(uuid,uuid,jsonb),public.motil_declare_fluid_closure_v2(uuid,uuid,boolean,text,text,boolean) TO service_role;
COMMIT;
