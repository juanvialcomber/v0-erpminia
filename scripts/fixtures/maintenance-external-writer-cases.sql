DO $external_cases$
DECLARE o uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); wo uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid(); result jsonb; receipt_count int;
BEGIN
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'admin','active');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,canonical_asset_id,work_type,status,timer_status,actual_duration_hours,external_cost) VALUES(wo,o,a,asset,'general','in_progress','idle',1,700),(other,o,a,asset,'general','in_progress','idle',1,0);
 SET LOCAL ROLE service_role;PERFORM set_config('mb09.actor',a::text,true);
 BEGIN PERFORM public.motil_add_external_service_preview_v1(o,wo,'fixture','service',NULL,current_date,300,'approved',NULL); RAISE EXCEPTION 'enabled mirror bypassed'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'EXTERNAL_COST_CUTOVER_REQUIRED' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM work_order_external_services WHERE work_order_id=wo) OR (SELECT external_cost FROM maintenance_work_orders WHERE id=wo)<>700 THEN RAISE EXCEPTION 'legacy overwritten'; END IF;
 RESET ROLE;
 -- Only disposable test disables representative legacy trigger to qualify writer.
 ALTER TABLE public.work_order_external_services DISABLE TRIGGER trg_sync_work_order_external_cost;
 SET LOCAL ROLE service_role;PERFORM set_config('mb09.actor',a::text,true);
 PERFORM set_config('mb10.event_fault','external_service_recorded',true);
 BEGIN PERFORM public.motil_add_external_service_preview_v1(o,wo,'fixture','service',NULL,current_date,300,'approved',NULL); RAISE EXCEPTION 'expected rollback'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE; END IF; END;
 PERFORM set_config('mb10.event_fault','',true);
 IF EXISTS(SELECT 1 FROM work_order_external_services WHERE work_order_id=wo) THEN RAISE EXCEPTION 'orphan service'; END IF;
 result:=public.motil_add_external_service_preview_v1(o,wo,'fixture','service',NULL,current_date,700,'approved',NULL);
 IF result->>'created_by'<>a::text OR (SELECT external_cost FROM maintenance_work_orders WHERE id=wo)<>700 OR (SELECT basis FROM mb11_external_cost_choice_fixture WHERE id=wo)<>'conflict' OR (SELECT effective FROM mb11_external_cost_choice_fixture WHERE id=wo) IS NOT NULL THEN RAISE EXCEPTION 'equal conflict lost'; END IF;
 result:=public.motil_add_external_service_preview_v1(o,other,'fixture','service',NULL,current_date,300,'approved',NULL);
 IF (SELECT effective FROM mb11_external_cost_choice_fixture WHERE id=other)<>300 OR (SELECT external_cost FROM maintenance_work_orders WHERE id=other)<>0 THEN RAISE EXCEPTION 'canonical amount not independent'; END IF;
 BEGIN PERFORM public.motil_add_external_service_preview_v1(o,other,'fixture','service',NULL,current_date,-1,'approved',NULL); RAISE EXCEPTION 'invalid cost accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 RESET ROLE;
 UPDATE maintenance_work_orders SET status='completed' WHERE id=other;
 SET LOCAL ROLE service_role;
 BEGIN PERFORM public.motil_add_external_service_preview_v1(o,other,'fixture','service',NULL,current_date,10,'approved',NULL); RAISE EXCEPTION 'terminal service added'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
 RESET ROLE;
 IF has_function_privilege('authenticated','public.motil_add_external_service_preview_v1(uuid,uuid,text,text,text,date,numeric,text,text)','execute') THEN RAISE EXCEPTION 'direct RPC exposed'; END IF;
END;$external_cases$;
