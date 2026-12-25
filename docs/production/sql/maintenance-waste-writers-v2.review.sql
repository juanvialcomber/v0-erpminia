-- MB-11 REVIEW ONLY: standalone waste generation and logistics; not a migration.
BEGIN;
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
REVOKE ALL ON FUNCTION public.motil_lock_waste_actor_preview_v1(uuid,uuid,text),public.motil_record_standalone_waste_v2(uuid,uuid,jsonb),public.motil_update_waste_logistics_v2(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_lock_waste_actor_preview_v1(uuid,uuid,text),public.motil_record_standalone_waste_v2(uuid,uuid,jsonb),public.motil_update_waste_logistics_v2(uuid,uuid,jsonb) TO service_role;
COMMIT;

