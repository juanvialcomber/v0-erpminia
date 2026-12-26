DO $delegates$
DECLARE o uuid:='00000000-0000-0000-0000-000000000011'; a uuid:='00000000-0000-0000-0000-000000000012'; pe uuid:='00000000-0000-0000-0000-000000000013'; sup uuid:='00000000-0000-0000-0000-000000000014'; tech uuid:='00000000-0000-0000-0000-000000000015'; cargo uuid:=gen_random_uuid(); w uuid; who uuid; req uuid; phase text; payload jsonb; msg text; receipt jsonb;
BEGIN
 INSERT INTO profiles(id,organization_id,role,status,cargo_id) VALUES(a,o,'tecnico','active',cargo),(sup,o,'jefe_mantencion','active',cargo),(tech,o,'tecnico','active',cargo);
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active'),(gen_random_uuid(),o,sup,'active'),(gen_random_uuid(),o,tech,'active');
 INSERT INTO role_matrix(cargo_id,module_key,access_level) VALUES(cargo,'mant_operaciones','ED');
 FOREACH phase IN ARRAY ARRAY['supervisor','technician','no_grant','expired','wrong_signer','running_delegate','inactive_actor','duplicate_identity'] LOOP
   w:=gen_random_uuid(); req:=gen_random_uuid(); who:=CASE WHEN phase='technician' THEN tech ELSE sup END;
   PERFORM set_config('mb09.actor',who::text,true);
   INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,work_type,status,timer_status,total_timer_seconds,total_timer_minutes,actual_duration_hours) VALUES(w,o,a,pe,'general','in_progress',CASE WHEN phase='running_delegate' THEN 'paused' ELSE 'idle' END,3600,60,1);
   INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES(o,w,'none',10);
   INSERT INTO work_order_evidence_files(organization_id,work_order_id,evidence_type) VALUES(o,w,'photo');
   IF phase='technician' THEN INSERT INTO work_order_close_technician_handoffs(organization_id,work_order_id,technician_profile_id,authorized_at,expires_at) VALUES(o,w,tech,now()-interval '1 hour',now()+interval '1 hour');
   ELSIF phase<>'no_grant' THEN INSERT INTO work_order_close_delegations(organization_id,work_order_id,supervisor_profile_id,authorized_at,expires_at) VALUES(o,w,sup,now()-interval '1 hour',CASE WHEN phase='expired' THEN now()-interval '1 minute' ELSE now()+interval '1 hour' END); END IF;
   payload:=jsonb_build_object('fluids_used',false,'fluid_usage_count',0,'linked_waste_count',0,'waste_status','not_applicable','declared_by_assigned_executor',false,'declared_by_closure_technician',who=tech,'declared_by_closure_supervisor',who=sup);
   INSERT INTO work_order_events(organization_id,work_order_id,event_type,actor_id,payload,summary) VALUES(o,w,'fluid_closure_declared',CASE WHEN phase='wrong_signer' THEN a ELSE who END,payload,'local fixture');
   IF phase='inactive_actor' THEN UPDATE profiles SET status='inactive' WHERE id=who; END IF;
   IF phase='duplicate_identity' THEN INSERT INTO people(organization_id,profile_id,employment_status) VALUES(o,who,'active'); END IF;
   IF phase IN ('supervisor','technician') THEN
      receipt:=close_work_order_safely_v2(o,w,req,9,NULL,NULL,false,false);
      IF receipt->>'actual_duration_hours' IS DISTINCT FROM '1' OR (SELECT closed_by FROM maintenance_work_orders WHERE id=w) IS DISTINCT FROM who THEN RAISE EXCEPTION 'incorrect delegated receipt %',phase; END IF;
      PERFORM set_config('mb09.actor',a::text,true);
      BEGIN PERFORM close_work_order_safely_v2(o,w,req,NULL,NULL,NULL,false,false); RAISE EXCEPTION 'cross-actor reuse'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
   ELSE
      msg:=CASE phase WHEN 'no_grant' THEN 'CLOSE_DELEGATION_DENIED' WHEN 'expired' THEN 'CLOSE_DELEGATION_DENIED' WHEN 'wrong_signer' THEN 'CLOSE_FLUID_DECLARATION_REQUIRED' WHEN 'running_delegate' THEN 'CLOSE_DELEGATED_TIMER_REQUIRED' WHEN 'inactive_actor' THEN 'CLOSE_ACTOR_DENIED' WHEN 'duplicate_identity' THEN 'CLOSE_IDENTITY_UNCONFIRMED' END;
      BEGIN PERFORM close_work_order_safely_v2(o,w,req,NULL,NULL,NULL,false,false); RAISE EXCEPTION 'unexpected delegation %',phase; EXCEPTION WHEN OTHERS THEN IF SQLERRM IS DISTINCT FROM msg THEN RAISE; END IF; END;
      IF (SELECT status FROM maintenance_work_orders WHERE id=w)<>'in_progress' OR EXISTS(SELECT 1 FROM work_order_closure_cost_snapshots WHERE work_order_id=w) THEN RAISE EXCEPTION 'unauthorized closure %',phase; END IF;
   END IF;
   UPDATE profiles SET status='active' WHERE id=who;
   RAISE NOTICE 'MB09 PASS %',phase;
 END LOOP;
 IF has_function_privilege('anon','public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean)','execute') OR has_function_privilege('authenticated','public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean)','execute') OR NOT has_function_privilege('service_role','public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean)','execute') THEN RAISE EXCEPTION 'invalid grants'; END IF;
 RAISE NOTICE 'MB09 COMPLETE delegate/ACL';
END;$delegates$;
