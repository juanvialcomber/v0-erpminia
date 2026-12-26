-- Test capability must remain false until explicit fixture override.
DO $ready$ BEGIN IF public.motil_assignment_preview_ready_v2() THEN RAISE EXCEPTION 'assignment marker accidentally true'; END IF; END;$ready$;
CREATE OR REPLACE FUNCTION public.motil_assignment_preview_ready_v2() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT true$$;
CREATE OR REPLACE FUNCTION public.motil_planning_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT true$$;
DO $cases$
DECLARE
 org uuid:='00000000-0000-0000-0000-000000001401'; a uuid:='00000000-0000-0000-0000-000000001402'; p1 uuid:='00000000-0000-0000-0000-000000001403'; actor_person uuid:=gen_random_uuid(); target_profile uuid:=gen_random_uuid();
 p2 uuid:=gen_random_uuid(); other_profile uuid:=gen_random_uuid(); inactive_profile uuid:=gen_random_uuid(); inactive_person uuid:=gen_random_uuid(); outside_org uuid:=gen_random_uuid(); outside_person uuid:=gen_random_uuid(); outside_profile uuid:=gen_random_uuid();
 admin_cargo uuid:=gen_random_uuid(); mechanic_cargo uuid:=gen_random_uuid(); head_cargo uuid:=gen_random_uuid(); head uuid:=gen_random_uuid(); head_person uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid();
 ot uuid:='00000000-0000-0000-0000-000000001404'; closed_ot uuid:=gen_random_uuid(); snap_ot uuid:=gen_random_uuid(); historical_ot uuid:=gen_random_uuid(); running_ot uuid:=gen_random_uuid(); support_ot uuid:=gen_random_uuid(); head_ot uuid:=gen_random_uuid(); generic_ot uuid:=gen_random_uuid(); plan_ot uuid:=gen_random_uuid();
 rv uuid:=gen_random_uuid(); badreview uuid:=gen_random_uuid(); selfreview uuid:=gen_random_uuid(); selfbad uuid:=gen_random_uuid();
 first jsonb; result jsonb; ver jsonb; new_ot uuid; count_before int;
BEGIN
 INSERT INTO public.cargos VALUES(admin_cargo,'jefe de planificación'),(mechanic_cargo,'mecánico terreno'),(head_cargo,'jefe de taller mina don jaime');
 INSERT INTO public.profiles(id,organization_id,role,status,cargo_id,full_name)
 VALUES(a,org,'admin','active',admin_cargo,'Fixture leader'),(target_profile,org,'tecnico','active',mechanic_cargo,'Person One'),
 (other_profile,org,'tecnico','active',mechanic_cargo,'Person Two'),(inactive_profile,org,'tecnico','inactive',mechanic_cargo,'Inactive'),
 (outside_profile,outside_org,'tecnico','active',mechanic_cargo,'Outside'),(head,org,'jefe_mantencion','active',head_cargo,'Workshop head');
 INSERT INTO public.people(id,organization_id,profile_id,employment_status,full_name,role_title)
 VALUES(actor_person,org,a,'active','Fixture leader','Jefe planificación'),(p1,org,target_profile,'active','Person One','Mecánico Mina Don Jaime'),
 (p2,org,other_profile,'active','Person Two','Mecánico Mina Peumo'),(inactive_person,org,inactive_profile,'active','Inactive','Mecánico'),
 (outside_person,outside_org,outside_profile,'active','Outside','Mecánico'),(head_person,org,head,'active','Workshop head','Jefe de taller mina Don Jaime');
 INSERT INTO public.role_matrix(cargo_id,module_key,access_level) VALUES(head_cargo,'mant_operaciones','ED');
 INSERT INTO auth.users VALUES(a),(target_profile),(other_profile),(head);
 INSERT INTO public.canonical_assets_current VALUES(asset,org,'Don Jaime',true);
 INSERT INTO public.maintenance_work_orders(id,organization_id,created_by,title,work_order_number,status,timer_status,assigned_person_id,assigned_to_name,workshop_site,canonical_asset_id,work_type,scheduled_date)
 VALUES(ot,org,a,'Fixture','ASSIGN','open','idle',NULL,NULL,NULL,asset,'preventive',current_date),
 (closed_ot,org,a,'Closed','CLOSED','completed','idle',NULL,NULL,NULL,asset,'preventive',current_date),
 (snap_ot,org,a,'Snapshot','SNAP','planned','idle',NULL,NULL,NULL,asset,'preventive',current_date),
 (historical_ot,org,NULL,'Historical','HIST','open','idle',NULL,NULL,NULL,asset,'preventive',current_date),
 (running_ot,org,a,'Running','RUN','open','running',NULL,NULL,NULL,asset,'preventive',current_date),
 (support_ot,org,a,'Support','SUP','open','idle',NULL,NULL,NULL,asset,'preventive',current_date),
 (head_ot,org,a,'Site','SITE','open','idle',NULL,NULL,'Don Jaime',asset,'preventive',current_date),
 (generic_ot,org,a,'Generic','GEN','open','idle',NULL,NULL,NULL,asset,'preventive',current_date),
 (plan_ot,org,a,'Plan','PLAN','open','idle',NULL,NULL,NULL,asset,'preventive',current_date+10);
 INSERT INTO public.work_order_closure_cost_snapshots(work_order_id,organization_id,closure_sequence,total_cost) VALUES(snap_ot,org,1,1);
 UPDATE public.maintenance_work_orders SET support_people=jsonb_build_array(jsonb_build_object('person_id',p1::text)) WHERE id=support_ot;
 PERFORM set_config('mb09.actor',a::text,false);
 ver:=public.fixture_assignment_expected(ot);
 first:=public.motil_assign_work_order_person_preview_v2(org,ot,p1,ver);
 IF first->'data'->>'assigned_person_id'<>p1::text OR first->'data'->>'assigned_to_name'<>'Person One' THEN RAISE EXCEPTION 'assignment failed'; END IF;
 BEGIN PERFORM public.motil_assign_work_order_person_preview_v2(org,ot,p2,ver); RAISE EXCEPTION 'stale assignment accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_PREIMAGE_CHANGED' THEN RAISE; END IF; END;
 PERFORM public.assign_work_order_person(ot,p1,a);
 IF (SELECT count(*) FROM public.work_order_events WHERE work_order_id=ot AND event_type='person_assigned')<>1 THEN RAISE EXCEPTION 'assignment replay duplicated'; END IF;
 BEGIN PERFORM public.assign_work_order_person(ot,p2,target_profile); RAISE EXCEPTION 'spoof accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ACTOR_DENIED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.assign_work_order_person(closed_ot,p1,a); RAISE EXCEPTION 'terminal accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_ORDER_FROZEN' THEN RAISE; END IF; END;
 BEGIN PERFORM public.assign_work_order_person(snap_ot,p1,a); RAISE EXCEPTION 'snapshot accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_ORDER_FROZEN' THEN RAISE; END IF; END;
 BEGIN PERFORM public.assign_work_order_person(running_ot,p1,a); RAISE EXCEPTION 'running accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_ORDER_FROZEN' THEN RAISE; END IF; END;
 BEGIN PERFORM public.assign_work_order_person(historical_ot,p1,a); RAISE EXCEPTION 'historical accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ORDER_SCOPE_DENIED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.assign_work_order_person(support_ot,p1,a); RAISE EXCEPTION 'support duplicate accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_SUPPORT_CONFLICT' THEN RAISE; END IF; END;
 BEGIN PERFORM public.assign_work_order_person(ot,inactive_person,a); RAISE EXCEPTION 'inactive profile accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_PERSON_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.assign_work_order_person(ot,outside_person,a); RAISE EXCEPTION 'cross tenant person accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_PERSON_INVALID' THEN RAISE; END IF; END;
 PERFORM set_config('mb09.actor',target_profile::text,false);
 BEGIN PERFORM public.assign_work_order_person(ot,p2,target_profile); RAISE EXCEPTION 'technician reassignment accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ACTOR_DENIED' THEN RAISE; END IF; END;
 PERFORM set_config('mb09.actor',head::text,false);
 BEGIN PERFORM public.assign_work_order_person(head_ot,p2,head); RAISE EXCEPTION 'out of site accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_WORKSHOP_DENIED' THEN RAISE; END IF; END;
 PERFORM public.assign_work_order_person(head_ot,p1,head);
 PERFORM set_config('mb09.actor',a::text,false);
 -- Generic lifecycle and planning share the guarded owner, without direct DML bypass.
 result:=public.motil_patch_work_order_preview_v2(org,generic_ot,public.fixture_lifecycle_expected(generic_ot),jsonb_build_object('assigned_person_id',p1,'assigned_to_name','ignored'));
 IF result->>'assigned_to_name'<>'Person One' THEN RAISE EXCEPTION 'generic lifecycle assignment failed'; END IF;
 SELECT jsonb_build_object('scheduled_date',scheduled_date,'assigned_person_id',assigned_person_id,'status',status,'timer_status',timer_status,'updated_at',updated_at,'canonical_asset_id',canonical_asset_id) INTO ver FROM public.maintenance_work_orders WHERE id=plan_ot;
 result:=public.motil_planning_replan_preview_v1(org,plan_ot,current_date+11,p2,ver);
 IF result->'workOrder'->>'assigned_person_id'<>p2::text THEN RAISE EXCEPTION 'planning assignment failed'; END IF;
 -- Atomic review creation: assignment and audit in same transaction.
 INSERT INTO public.operational_maintenance_reviews(id,organization_id,source_report_id,canonical_asset_id,review_reason,status)
 VALUES(rv,org,gen_random_uuid(),asset,'out_of_service','accepted'),(badreview,org,gen_random_uuid(),asset,'out_of_service','accepted'),(selfreview,org,gen_random_uuid(),asset,'out_of_service','accepted'),(selfbad,org,gen_random_uuid(),asset,'out_of_service','accepted');
 result:=public.motil_create_review_work_order_assigned_preview_v2(org,rv,asset,p1,a,'Review OT','corrective','critical',current_date,NULL);
 new_ot:=(result->'data'->>'id')::uuid;
 IF new_ot IS NULL OR result->'data'->>'assigned_person_id'<>p1::text OR (result->>'idempotentReplay')::boolean THEN RAISE EXCEPTION 'review creation assignment failed'; END IF;
 result:=public.motil_create_review_work_order_assigned_preview_v2(org,rv,asset,p1,a,'Retry title','corrective','critical',current_date,NULL);
 IF (result->'data'->>'id')::uuid<>new_ot OR NOT (result->>'idempotentReplay')::boolean THEN RAISE EXCEPTION 'review replay failed'; END IF;
 -- A matching replay after closure is an immutable receipt, not reassignment.
 UPDATE public.maintenance_work_orders SET status='completed',closed_at=clock_timestamp() WHERE id=new_ot;
 INSERT INTO public.work_order_closure_cost_snapshots(work_order_id,organization_id,closure_sequence,total_cost) VALUES(new_ot,org,1,42);
 result:=public.motil_create_review_work_order_assigned_preview_v2(org,rv,asset,p1,a,'Retry after close','corrective','critical',current_date,NULL);
 IF result->'data'->>'status'<>'completed' OR NOT (result->>'idempotentReplay')::boolean OR
  (SELECT total_cost FROM public.work_order_closure_cost_snapshots WHERE work_order_id=new_ot)<>42 OR
  (SELECT count(*) FROM public.work_order_events WHERE work_order_id=new_ot AND event_type='person_assigned')<>1
 THEN RAISE EXCEPTION 'completed replay altered record'; END IF;

 BEGIN PERFORM public.motil_create_review_work_order_assigned_preview_v2(org,rv,asset,p2,a,'Retry','corrective','critical',current_date,NULL); RAISE EXCEPTION 'conflicting review replay accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'ASSIGNMENT_REVIEW_ALREADY_ASSIGNED' THEN RAISE; END IF; END;
 SELECT count(*) INTO count_before FROM public.maintenance_work_orders WHERE organization_id=org;
 PERFORM set_config('mb14.fail_assignment','on',false);
 BEGIN PERFORM public.motil_create_review_work_order_assigned_preview_v2(org,badreview,asset,p1,a,'Rollback','corrective','critical',current_date,NULL); RAISE EXCEPTION 'review audit failure accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'fixture assignment audit failure' THEN RAISE; END IF; END;
 PERFORM set_config('mb14.fail_assignment','off',false);
 IF (SELECT linked_work_order_id FROM public.operational_maintenance_reviews WHERE id=badreview) IS NOT NULL OR (SELECT count(*) FROM public.maintenance_work_orders WHERE organization_id=org)<>count_before THEN RAISE EXCEPTION 'atomic review rollback failed'; END IF;
 PERFORM set_config('mb09.actor',target_profile::text,false);
 result:=public.motil_create_review_work_order_assigned_preview_v2(org,selfreview,asset,p1,target_profile,'Self','corrective','critical',current_date,NULL);
 IF result->'data'->>'assigned_person_id'<>p1::text THEN RAISE EXCEPTION 'valid self creation failed'; END IF;
 BEGIN PERFORM public.motil_create_review_work_order_assigned_preview_v2(org,selfbad,asset,p2,target_profile,'Other','corrective','critical',current_date,NULL); RAISE EXCEPTION 'unauthorized self assignment accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ACTOR_DENIED' THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','public.assign_work_order_person(uuid,uuid,uuid)','EXECUTE') OR has_function_privilege('service_role','public.motil_apply_assignment_v2(uuid,uuid,uuid,jsonb,boolean)','EXECUTE') THEN RAISE EXCEPTION 'assignment ACL exposed'; END IF;
END;$cases$;
-- Actual service_role direct update denied, canonical reviewed RPC allowed.
SET ROLE service_role;
SELECT set_config('mb09.actor','00000000-0000-0000-0000-000000001402',false);
DO $role$
DECLARE org uuid:='00000000-0000-0000-0000-000000001401'; ot uuid:='00000000-0000-0000-0000-000000001404'; p1 uuid:='00000000-0000-0000-0000-000000001403'; result jsonb;
BEGIN
 BEGIN UPDATE public.maintenance_work_orders SET assigned_person_id=NULL WHERE id=ot; RAISE EXCEPTION 'direct assignment accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'ASSIGNMENT_RPC_REQUIRED' THEN RAISE; END IF; END;
 result:=public.motil_assign_work_order_person_preview_v2(org,ot,NULL,public.fixture_assignment_expected(ot));
 IF result->'data'->>'assigned_person_id' IS NOT NULL THEN RAISE EXCEPTION 'service-role qualified unassignment failed'; END IF;
 PERFORM public.assign_work_order_person(ot,p1,NULL);
 IF (SELECT assigned_person_id FROM public.maintenance_work_orders WHERE id=ot) IS DISTINCT FROM p1 THEN RAISE EXCEPTION 'legacy service-role assignment failed'; END IF;
END;$role$;
RESET ROLE;
