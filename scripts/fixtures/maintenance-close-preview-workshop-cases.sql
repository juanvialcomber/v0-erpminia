DO $scope_cases$
DECLARE o uuid:='00000000-0000-0000-0000-000000002101'; a uuid:='00000000-0000-0000-0000-000000002102'; pe uuid:='00000000-0000-0000-0000-000000002103'; other uuid:=gen_random_uuid(); cargo uuid:=gen_random_uuid(); wo uuid; phase text; asset uuid:=gen_random_uuid(); outcome uuid;
BEGIN
 INSERT INTO cargos(id,name) VALUES(cargo,'Jefe de Taller Mina Peumo');
 INSERT INTO profiles(id,organization_id,role,status,cargo_id) VALUES(a,o,'jefe_mantencion','active',cargo);
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active'),(other,o,gen_random_uuid(),'active');
 INSERT INTO role_matrix(cargo_id,module_key,access_level) VALUES(cargo,'mant_operaciones','ED');
 FOREACH phase IN ARRAY ARRAY['own_site','foreign_site','unclassified_own','unclassified_other','ambiguous_identity'] LOOP
  wo:=gen_random_uuid();
  INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours,workshop_site)
  VALUES(wo,o,a,CASE WHEN phase='unclassified_own' THEN pe ELSE other END,asset,'general','in_progress','idle',1,CASE WHEN phase IN ('own_site','ambiguous_identity') THEN 'Peumo' WHEN phase='foreign_site' THEN 'Don Jaime' ELSE NULL END);
  IF phase='ambiguous_identity' THEN INSERT INTO people(organization_id,profile_id,employment_status) VALUES(o,a,'active'); END IF;
  SET LOCAL ROLE service_role;
  PERFORM set_config('mb09.actor',a::text,true);
  IF phase IN ('own_site','unclassified_own') THEN
    outcome:=public.motil_lock_execution_writer_v1(o,wo);
    IF outcome IS DISTINCT FROM a THEN RAISE EXCEPTION 'valid workshop scope denied'; END IF;
  ELSE
    BEGIN PERFORM public.motil_lock_execution_writer_v1(o,wo); RAISE EXCEPTION 'scope leaked'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_WORKSHOP_DENIED' THEN RAISE; END IF; END;
  END IF;
  RESET ROLE;
 END LOOP;
 IF has_function_privilege('authenticated','public.motil_assert_workshop_scope_preview_v1(uuid,uuid,uuid)','execute') THEN RAISE EXCEPTION 'scope helper exposed'; END IF;
END;$scope_cases$;
