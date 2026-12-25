-- Isolated role test, NOT a deployed privilege policy. Re-create intentionally broad direct grants
-- to prove the candidate trigger stops a status write even when table privileges permit it.
DO $seed$
DECLARE o uuid:='00000000-0000-0000-0000-000000000301'; a uuid:='00000000-0000-0000-0000-000000000302'; pe uuid:='00000000-0000-0000-0000-000000000303'; w uuid:='00000000-0000-0000-0000-000000000304';
BEGIN
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'tecnico','active');
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,work_type,status,timer_status,actual_duration_hours) VALUES(w,o,a,pe,'general','in_progress','idle',1);
 INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES(o,w,'none',1);
 INSERT INTO work_order_evidence_files(organization_id,work_order_id,evidence_type) VALUES(o,w,'photo');
 INSERT INTO work_order_events(organization_id,work_order_id,event_type,actor_id,payload,summary) VALUES(o,w,'fluid_closure_declared',a,'{"fluids_used":false,"fluid_usage_count":0,"linked_waste_count":0,"waste_status":"not_applicable","declared_by_assigned_executor":true}','fixture');
END;$seed$;
GRANT USAGE ON SCHEMA public TO authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_work_orders TO authenticated,service_role;
DO $verify$
BEGIN
 SET LOCAL ROLE authenticated;
 BEGIN UPDATE maintenance_work_orders SET status='completed' WHERE id='00000000-0000-0000-0000-000000000304'; RAISE EXCEPTION 'direct authenticated write passed'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_ATOMIC_RPC_REQUIRED' THEN RAISE; END IF; END;
 BEGIN PERFORM close_work_order_safely('00000000-0000-0000-0000-000000000304'); RAISE EXCEPTION 'old authenticated rpc passed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RESET ROLE;
 SET LOCAL ROLE service_role;
 BEGIN UPDATE maintenance_work_orders SET status='completed' WHERE id='00000000-0000-0000-0000-000000000304'; RAISE EXCEPTION 'direct service write passed'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_ATOMIC_RPC_REQUIRED' THEN RAISE; END IF; END;
 BEGIN INSERT INTO maintenance_work_orders(id,status) VALUES(gen_random_uuid(),'completed'); RAISE EXCEPTION 'direct service insertion passed'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_ATOMIC_RPC_REQUIRED' THEN RAISE; END IF; END;
 BEGIN PERFORM close_work_order_safely('00000000-0000-0000-0000-000000000304'); RAISE EXCEPTION 'old service rpc passed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('mb09.actor','00000000-0000-0000-0000-000000000302',true);
 PERFORM close_work_order_safely_v2('00000000-0000-0000-0000-000000000301','00000000-0000-0000-0000-000000000304','00000000-0000-0000-0000-000000000305',NULL,NULL,NULL,false,false);
 RESET ROLE;
 IF (SELECT count(*) FROM work_order_closure_cost_snapshots WHERE work_order_id='00000000-0000-0000-0000-000000000304')<>1 OR (SELECT status FROM maintenance_work_orders WHERE id='00000000-0000-0000-0000-000000000304')<>'completed' THEN RAISE EXCEPTION 'trusted closure failed'; END IF;
END;$verify$;
