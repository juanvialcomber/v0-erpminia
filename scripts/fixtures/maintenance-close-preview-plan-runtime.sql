DO $execution$
DECLARE o uuid:='00000000-0000-0000-0000-000000001201'; a uuid:='00000000-0000-0000-0000-000000001202'; pe uuid:='00000000-0000-0000-0000-000000001203'; wo uuid:=gen_random_uuid(); plan uuid:=gen_random_uuid(); step uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid(); rid uuid; sid uuid;
BEGIN
 PERFORM set_config('mb09.actor',a::text,true);
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'tecnico','active');
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours) VALUES(wo,o,a,pe,asset,'corrective','in_progress','idle',1);
 INSERT INTO maintenance_standard_job_plans(id,organization_id,status) VALUES(plan,o,'approved');
 INSERT INTO maintenance_standard_job_plan_steps(id,organization_id,plan_id) VALUES(step,o,plan);
 INSERT INTO maintenance_standard_job_plan_applications(organization_id,plan_id,work_order_id,status) VALUES(o,plan,wo,'active');
 PERFORM set_config('mb10.event_fault','standard_plan_step_completed',true);
 BEGIN PERFORM public.motil_complete_standard_plan_step_preview_v2(o,wo,step,'fixture'); RAISE EXCEPTION 'unexpected plan success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM work_order_standard_plan_step_executions WHERE work_order_id=wo) THEN RAISE EXCEPTION 'partial plan commit'; END IF;
 PERFORM set_config('mb10.event_fault','runtime_evidence_recorded',true);
 BEGIN PERFORM public.motil_record_runtime_evidence_preview_v2(o,wo,100,clock_timestamp(),NULL,'fixture'); RAISE EXCEPTION 'unexpected runtime success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM asset_runtime_readings WHERE organization_id=o) OR EXISTS(SELECT 1 FROM work_order_runtime_evidence WHERE work_order_id=wo) THEN RAISE EXCEPTION 'partial runtime commit'; END IF;
 PERFORM set_config('mb10.event_fault','',true);
 sid:=public.motil_complete_standard_plan_step_preview_v2(o,wo,step,'fixture');
 rid:=public.motil_record_runtime_evidence_preview_v2(o,wo,100,clock_timestamp(),NULL,'fixture');
 IF sid IS NULL OR rid IS NULL OR (SELECT count(*) FROM work_order_events WHERE work_order_id=wo AND event_type IN ('standard_plan_step_completed','runtime_evidence_recorded'))<>2 THEN RAISE EXCEPTION 'missing execution receipts'; END IF;
 UPDATE maintenance_work_orders SET status='completed' WHERE id=wo;
 BEGIN PERFORM public.motil_complete_standard_plan_step_preview_v2(o,wo,step,'fixture'); RAISE EXCEPTION 'late plan accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_record_runtime_evidence_preview_v2(o,wo,200,clock_timestamp(),NULL,'fixture'); RAISE EXCEPTION 'late runtime accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM asset_runtime_readings WHERE organization_id=o)<>1 OR (SELECT count(*) FROM work_order_standard_plan_step_executions WHERE work_order_id=wo)<>1 THEN RAISE EXCEPTION 'late writer changed record'; END IF;
END;$execution$;
