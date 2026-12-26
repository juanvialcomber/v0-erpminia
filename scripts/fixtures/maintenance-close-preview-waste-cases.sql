-- MB-11 schema-shaped positive and negative tests, disposable fixture only.
DO $cases$
DECLARE org uuid:=gen_random_uuid(); other_org uuid:=gen_random_uuid(); owner uuid:=gen_random_uuid(); owner_person uuid:=gen_random_uuid(); tech uuid:=gen_random_uuid(); tech_person uuid:=gen_random_uuid(); admin uuid:=gen_random_uuid(); ed uuid:=gen_random_uuid(); ed_person uuid:=gen_random_uuid(); ed_cargo uuid:=gen_random_uuid(); wo uuid:=gen_random_uuid(); other_ot uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid(); waste_id uuid; sig jsonb; result jsonb; gen jsonb:='{"waste_code":"used_filter","waste_name":"Filtro usado","quantity":2,"unit":"unit","classification":"to_classify"}'; before_count int;
BEGIN
 INSERT INTO profiles(id,organization_id,role,status,cargo_id) VALUES(owner,org,'tecnico','active',null),(tech,org,'tecnico','active',null),(admin,org,'admin','active',null),(ed,org,'jefe_mantencion','active',ed_cargo);
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(owner_person,org,owner,'active'),(tech_person,org,tech,'active'),(ed_person,org,ed,'active');
 INSERT INTO cargos VALUES(ed_cargo,'Jefe de taller mina Peumo');
 INSERT INTO role_matrix(cargo_id,module_key,access_level) VALUES(ed_cargo,'mant_operaciones','ED');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours,workshop_site) VALUES(wo,org,owner,owner_person,asset,'general','in_progress','idle',1,'Peumo'),(other_ot,org,owner,owner_person,asset,'general','in_progress','idle',1,'Don Jaime');
 INSERT INTO work_order_close_technician_handoffs(organization_id,work_order_id,technician_profile_id,authorized_at,expires_at) VALUES(org,wo,tech,now()-interval '1 hour',now()+interval '1 hour');
 SET LOCAL ROLE service_role;
 PERFORM set_config('mb09.actor',owner::text,true);
 result:=public.motil_record_standalone_waste_v2(org,wo,gen);waste_id:=(result->'data'->>'id')::uuid;
 IF result->'data'->>'status'<>'generated' OR result->'data'->>'created_by'<>owner::text OR result->>'complianceCertified'<>'false' THEN RAISE EXCEPTION 'MB11 assigned generation failed'; END IF;
 IF (SELECT count(*) FROM work_order_events WHERE work_order_id=wo AND source_record_id=waste_id::text AND event_type='waste_generated')<>1 THEN RAISE EXCEPTION 'MB11 missing generation event'; END IF;
 -- Atomic rollback when event insert fails.
 SELECT count(*) INTO before_count FROM maintenance_waste_records WHERE work_order_id=wo;
 PERFORM set_config('mb10.event_fault','waste_generated',true);
 BEGIN PERFORM public.motil_record_standalone_waste_v2(org,wo,gen);RAISE EXCEPTION 'MB11 expected fault';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE;END IF;END;
 PERFORM set_config('mb10.event_fault','',true);
 IF (SELECT count(*) FROM maintenance_waste_records WHERE work_order_id=wo)<>before_count THEN RAISE EXCEPTION 'MB11 orphan waste'; END IF;
 -- Delegated technician can add but cannot modify existing logistics.
 PERFORM set_config('mb09.actor',tech::text,true);
 PERFORM public.motil_record_standalone_waste_v2(org,wo,gen);
 BEGIN PERFORM public.motil_update_waste_logistics_v2(org,wo,jsonb_build_object('waste_id',waste_id,'status','stored','storage_location','Bodega'));RAISE EXCEPTION 'MB11 delegation PATCH accepted';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- ED workshop scoped and admin with no people record allowed.
 PERFORM set_config('mb09.actor',ed::text,true);
 PERFORM public.motil_record_standalone_waste_v2(org,wo,gen);
 BEGIN PERFORM public.motil_record_standalone_waste_v2(org,other_ot,gen);RAISE EXCEPTION 'MB11 cross workshop accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('mb09.actor',admin::text,true);
 PERFORM public.motil_record_standalone_waste_v2(org,wo,gen);
 BEGIN PERFORM public.motil_record_standalone_waste_v2(other_org,wo,gen);RAISE EXCEPTION 'MB11 cross tenant accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 -- Closure changes signature on new generation, not logistics; freeze facts.
 sig:=public.motil_fluid_signature_v2(org,wo);
 PERFORM set_config('mb09.actor',owner::text,true);
 result:=public.motil_update_waste_logistics_v2(org,wo,jsonb_build_object('waste_id',waste_id,'status','stored','storage_location','Bodega'));
 IF result->'data'->>'stored_at' IS NULL OR public.motil_fluid_signature_v2(org,wo) IS DISTINCT FROM sig THEN RAISE EXCEPTION 'MB11 logistics changed generation signature'; END IF;
 BEGIN PERFORM public.motil_update_waste_logistics_v2(org,wo,jsonb_build_object('waste_id',waste_id,'status','generated'));RAISE EXCEPTION 'MB11 regression accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 BEGIN PERFORM public.motil_update_waste_logistics_v2(org,wo,jsonb_build_object('waste_id',waste_id,'status','stored','storage_location',null));RAISE EXCEPTION 'MB11 explicit clearing accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 -- Event insert failure rolls back PATCH.
 PERFORM set_config('mb10.event_fault','waste_removed',true);
 BEGIN PERFORM public.motil_update_waste_logistics_v2(org,wo,jsonb_build_object('waste_id',waste_id,'status','removed','destination_name','Gestor'));RAISE EXCEPTION 'MB11 expected fault';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE;END IF;END;
 PERFORM set_config('mb10.event_fault','',true);
 IF (SELECT status FROM maintenance_waste_records WHERE id=waste_id)<>'stored' THEN RAISE EXCEPTION 'MB11 orphan logistics';END IF;
 RESET ROLE;
 -- Explicit fixture-only terminal status for lane test. No claim of actual close.
 UPDATE maintenance_work_orders SET status='completed' WHERE id=wo;
 SET LOCAL ROLE service_role; PERFORM set_config('mb09.actor',owner::text,true);
 BEGIN PERFORM public.motil_record_standalone_waste_v2(org,wo,gen);RAISE EXCEPTION 'MB11 terminal generation accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;END;
 result:=public.motil_update_waste_logistics_v2(org,wo,jsonb_build_object('waste_id',waste_id,'status','removed','destination_name','Gestor'));
 result:=public.motil_update_waste_logistics_v2(org,wo,jsonb_build_object('waste_id',waste_id,'status','closed'));
 IF result->'data'->>'status'<>'closed' OR result->'data'->>'closed_at' IS NULL OR public.motil_fluid_signature_v2(org,wo) IS DISTINCT FROM sig THEN RAISE EXCEPTION 'MB11 terminal logistics failed';END IF;
 IF (SELECT status FROM maintenance_work_orders WHERE id=wo)<>'completed' THEN RAISE EXCEPTION 'MB11 reopens OT';END IF;
 RESET ROLE;
 IF has_function_privilege('authenticated','public.motil_record_standalone_waste_v2(uuid,uuid,jsonb)','execute') OR has_function_privilege('anon','public.motil_update_waste_logistics_v2(uuid,uuid,jsonb)','execute') THEN RAISE EXCEPTION 'MB11 direct client execute';END IF;
 RAISE NOTICE 'MB11_WASTE_CASES_OK';
END;$cases$;

