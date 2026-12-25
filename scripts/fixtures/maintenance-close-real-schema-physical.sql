-- Test only after actual version 20261222144500 executes on isolated preimage.
DO $physical$
DECLARE o uuid:='00000000-0000-0000-0000-000000000201'; a uuid:='00000000-0000-0000-0000-000000000202'; pe uuid:='00000000-0000-0000-0000-000000000203'; w uuid; u uuid; z uuid; phase text; payload jsonb; receipt jsonb; msg text; asset uuid:=gen_random_uuid();
BEGIN
 PERFORM set_config('mb09.actor',a::text,true);
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'tecnico','active');
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active');
 FOREACH phase IN ARRAY ARRAY['scheduled_no_fluid','linked_waste','missing_physical_waste','stale_waste','schedule_pending_plan','corrective_missing_runtime'] LOOP
   w:=gen_random_uuid(); u:=gen_random_uuid(); z:=gen_random_uuid();
   INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,work_type,status,timer_status,actual_duration_hours,canonical_asset_id,scheduled_date,root_cause,preventive_actions)
   VALUES(w,o,a,pe,CASE WHEN phase IN ('scheduled_no_fluid','schedule_pending_plan') THEN 'preventive' WHEN phase='corrective_missing_runtime' THEN 'corrective' ELSE 'general' END,'in_progress','idle',1,asset,CASE WHEN phase IN ('scheduled_no_fluid','schedule_pending_plan') THEN current_date ELSE NULL END,CASE WHEN phase='corrective_missing_runtime' THEN 'cause' END,CASE WHEN phase='corrective_missing_runtime' THEN 'action' END);
   INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES(o,w,'none',42);
   INSERT INTO work_order_evidence_files(organization_id,work_order_id,evidence_type) VALUES(o,w,'photo');
   IF phase='schedule_pending_plan' THEN INSERT INTO work_order_standard_plan_execution_v1(organization_id,work_order_id,execution_status) VALUES(o,w,'pending'); END IF;
   IF phase NOT IN ('scheduled_no_fluid','schedule_pending_plan') THEN
     IF phase IN ('linked_waste','missing_physical_waste','stale_waste') THEN
       INSERT INTO maintenance_fluid_usage_records(id,organization_id,work_order_id,canonical_asset_id) VALUES(u,o,w,asset);
       IF phase<>'missing_physical_waste' THEN INSERT INTO maintenance_waste_records(id,organization_id,work_order_id,canonical_asset_id) VALUES(z,o,w,asset); END IF;
       INSERT INTO work_order_events(organization_id,work_order_id,event_type,actor_id,payload,source_table,source_record_id,summary) VALUES(o,w,'waste_generated',a,jsonb_build_object('source_fluid_usage_id',u),'maintenance_waste_records',z::text,'fixture');
       payload:=jsonb_build_object('fluids_used',true,'fluid_usage_count',1,'linked_waste_count',1,'waste_status','linked','declared_by_assigned_executor',true);
     ELSE payload:=jsonb_build_object('fluids_used',false,'fluid_usage_count',0,'linked_waste_count',0,'waste_status','not_applicable','declared_by_assigned_executor',true);
     END IF;
     INSERT INTO work_order_events(organization_id,work_order_id,event_type,actor_id,payload,summary) VALUES(o,w,'fluid_closure_declared',a,payload,'fixture');
     IF phase='stale_waste' THEN UPDATE maintenance_waste_records SET updated_at=clock_timestamp()+interval '1 second' WHERE id=z; END IF;
   END IF;
   IF phase IN ('scheduled_no_fluid','linked_waste') THEN
      receipt:=close_work_order_safely_v2(o,w,gen_random_uuid(),NULL,NULL,NULL,false,false);
      IF (SELECT status FROM maintenance_work_orders WHERE id=w)<>'completed' OR (SELECT count(*) FROM work_order_closure_cost_snapshots WHERE work_order_id=w)<>1 THEN RAISE EXCEPTION 'missing expected physical closure %',phase; END IF;
   ELSE
      msg:=CASE phase WHEN 'missing_physical_waste' THEN 'CLOSE_FLUID_DECLARATION_STALE' WHEN 'stale_waste' THEN 'CLOSE_FLUID_DECLARATION_STALE' WHEN 'schedule_pending_plan' THEN 'Completa todos los pasos del plan estándar antes de cerrar la OT' WHEN 'corrective_missing_runtime' THEN 'Registra el horómetro o documenta por qué no está disponible antes de cerrar' END;
      BEGIN PERFORM close_work_order_safely_v2(o,w,gen_random_uuid(),NULL,NULL,NULL,false,false); RAISE EXCEPTION 'unexpected physical closure %',phase; EXCEPTION WHEN OTHERS THEN IF SQLERRM IS DISTINCT FROM msg THEN RAISE; END IF; END;
      IF (SELECT status FROM maintenance_work_orders WHERE id=w)<>'in_progress' OR EXISTS(SELECT 1 FROM work_order_closure_cost_snapshots WHERE work_order_id=w) THEN RAISE EXCEPTION 'physical guard rollback failed %',phase; END IF;
   END IF;
   RAISE NOTICE 'MB09 PASS %',phase;
 END LOOP;
END;$physical$;
