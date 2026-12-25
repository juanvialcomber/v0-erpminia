-- Local test data only.
DO $test$
DECLARE o uuid:='00000000-0000-0000-0000-000000000001'; a uuid:='00000000-0000-0000-0000-000000000002'; pe uuid:='00000000-0000-0000-0000-000000000003'; w uuid; req uuid; out1 jsonb; out2 jsonb; phase text; counter integer:=0;
BEGIN
 PERFORM set_config('mb09.actor',a::text,true);
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'tecnico','active');
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active');
 FOREACH phase IN ARRAY ARRAY['running','paused','rollback','missing_photo','wrong_org','scheduled','stale_fluid','reopened'] LOOP
  w:=gen_random_uuid(); req:=gen_random_uuid();
  INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,work_type,status,timer_status,timer_start_time,total_timer_seconds,total_timer_minutes,actual_duration_hours,root_cause,preventive_actions) VALUES(w,o,a,pe,'general','in_progress',CASE WHEN phase='paused' THEN 'paused' ELSE 'running' END,now()-interval '1 hour',3600,60,1,'old','old');
  INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,open_labor_entries,total_cost) VALUES(o,w,'none',CASE WHEN phase='rollback' THEN 1 ELSE 0 END,25);
  INSERT INTO work_order_supervisor_reviews(work_order_id,organization_id,status) VALUES(w,o,'rejected');
  IF phase<>'missing_photo' THEN INSERT INTO work_order_evidence_files(organization_id,work_order_id,evidence_type) VALUES(o,w,'photo'); END IF;
  INSERT INTO work_order_events(organization_id,work_order_id,event_type,actor_id,payload,summary) VALUES(o,w,'fluid_closure_declared',a,'{"fluids_used":false,"fluid_usage_count":0,"linked_waste_count":0,"waste_status":"not_applicable","declared_by_assigned_executor":true}', 'local fixture');
  IF phase='scheduled' THEN UPDATE maintenance_work_orders SET work_type='preventive',scheduled_date=current_date WHERE id=w; END IF;
  IF phase='stale_fluid' THEN INSERT INTO maintenance_fluid_usage_records(organization_id,work_order_id) VALUES(o,w); END IF;
  IF phase IN ('running','paused','reopened') THEN
   out1:=close_work_order_safely_v2(o,w,req,NULL,'new','new',true,true);
   out2:=close_work_order_safely_v2(o,w,req,NULL,'new','new',true,true);
   IF out1->>'event_id' IS DISTINCT FROM out2->>'event_id' OR out2->>'idempotent' IS DISTINCT FROM 'true' OR (SELECT count(*) FROM work_order_events WHERE work_order_id=w AND event_type='work_order_closed')<>1 OR (SELECT count(*) FROM work_order_closure_cost_snapshots WHERE work_order_id=w)<>1 OR (SELECT status FROM work_order_supervisor_reviews WHERE work_order_id=w)<>'pending' OR (SELECT timer_status FROM maintenance_work_orders WHERE id=w)<>'idle' THEN RAISE EXCEPTION 'invalid positive receipt %',phase; END IF;
   IF phase='reopened' THEN
    UPDATE maintenance_work_orders SET status='in_progress' WHERE id=w;
    BEGIN PERFORM close_work_order_safely_v2(o,w,req,NULL,'x','x',true,true); RAISE EXCEPTION 'unexpected consumed request'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_REQUEST_ALREADY_CONSUMED' THEN RAISE; END IF; END;
   END IF;
  ELSE
   BEGIN
    PERFORM close_work_order_safely_v2(CASE WHEN phase='wrong_org' THEN gen_random_uuid() ELSE o END,w,req,NULL,'new','new',true,true);
    RAISE EXCEPTION 'unexpected success %',phase;
   EXCEPTION WHEN OTHERS THEN
    IF SQLERRM IS DISTINCT FROM (CASE phase WHEN 'rollback' THEN 'Hay registros de trabajo aún abiertos' WHEN 'missing_photo' THEN 'CLOSE_PHOTO_REQUIRED' WHEN 'wrong_org' THEN 'CLOSE_ORDER_SCOPE_DENIED' WHEN 'scheduled' THEN 'CLOSE_SCHEMA_RECONCILIATION_REQUIRED' WHEN 'stale_fluid' THEN 'CLOSE_FLUID_DECLARATION_STALE' END) THEN RAISE; END IF;
   END;
   IF (SELECT status FROM maintenance_work_orders WHERE id=w)<>'in_progress' OR (SELECT timer_status FROM maintenance_work_orders WHERE id=w)<>'running' OR (SELECT root_cause FROM maintenance_work_orders WHERE id=w)<>'old' OR (SELECT count(*) FROM work_order_closure_cost_snapshots WHERE work_order_id=w)<>0 OR (SELECT count(*) FROM work_order_events WHERE work_order_id=w AND event_type IN ('work_order_closed','timer_terminate'))<>0 OR (SELECT status FROM work_order_supervisor_reviews WHERE work_order_id=w)<>'rejected' THEN RAISE EXCEPTION 'rollback invalid %',phase; END IF;
  END IF;
  counter:=counter+1; RAISE NOTICE 'MB09 PASS %',phase;
 END LOOP;
 RAISE NOTICE 'MB09 COMPLETE %',counter;
END;$test$;
