DO $support_cases$
DECLARE o uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); pe uuid:=gen_random_uuid(); helper uuid:=gen_random_uuid(); wo uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid(); r jsonb;
BEGIN
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'admin','active');
 INSERT INTO people(id,organization_id,profile_id,employment_status,full_name) VALUES(pe,o,a,'active','Fixture executor'),(helper,o,gen_random_uuid(),'active','Fixture support');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours) VALUES(wo,o,a,pe,asset,'general','in_progress','idle',1);
 SET LOCAL ROLE service_role; PERFORM set_config('mb09.actor',a::text,true);
 PERFORM set_config('mb10.event_fault','work_order_updated',true);
 BEGIN PERFORM public.motil_change_work_order_support_preview_v2(o,wo,'add_support',helper,NULL); RAISE EXCEPTION 'expected event failure'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE; END IF; END;
 PERFORM set_config('mb10.event_fault','',true);
 IF (SELECT support_people FROM maintenance_work_orders WHERE id=wo)<>'[]'::jsonb THEN RAISE EXCEPTION 'partial support update'; END IF;
 r:=public.motil_change_work_order_support_preview_v2(o,wo,'add_support',helper,NULL);
 IF jsonb_array_length(r)<>1 THEN RAISE EXCEPTION 'support not added'; END IF;
 r:=public.motil_change_work_order_support_preview_v2(o,wo,'add_support',helper,NULL);
 IF (SELECT count(*) FROM work_order_events WHERE work_order_id=wo)<>1 THEN RAISE EXCEPTION 'idempotent support event repeated'; END IF;
 r:=public.motil_change_work_order_support_preview_v2(o,wo,'set_support_hours',helper,'1,25');
 IF (r->0->>'worked_hours')::numeric<>1.25 THEN RAISE EXCEPTION 'wrong support hours'; END IF;
 BEGIN PERFORM public.motil_change_work_order_support_preview_v2(o,wo,'remove_support',helper,NULL); RAISE EXCEPTION 'removed worked support'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'SUPPORT_HAS_RECORDED_HOURS' THEN RAISE; END IF; END;
 RESET ROLE;
 INSERT INTO work_order_labor_entries(organization_id,work_order_id,canonical_asset_id,technician_id,technician_name,started_at,ended_at,hourly_cost) VALUES(o,wo,asset,helper,'Fixture support',now(),now()+interval '1 hour',0);
 SET LOCAL ROLE service_role; PERFORM set_config('mb09.actor',a::text,true);
 BEGIN PERFORM public.motil_change_work_order_support_preview_v2(o,wo,'set_support_hours',helper,'2'); RAISE EXCEPTION 'manual hours double counted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'SUPPORT_HAS_CANONICAL_LABOR' THEN RAISE; END IF; END;
 RESET ROLE;
 UPDATE maintenance_work_orders SET status='completed' WHERE id=wo;
 SET LOCAL ROLE service_role;
 BEGIN PERFORM public.motil_change_work_order_support_preview_v2(o,wo,'remove_support',helper,NULL); RAISE EXCEPTION 'terminal roster changed'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
 RESET ROLE;
END;$support_cases$;
