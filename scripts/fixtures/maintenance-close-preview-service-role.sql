DO $role$
DECLARE o uuid:='00000000-0000-0000-0000-000000001301'; a uuid:='00000000-0000-0000-0000-000000001302'; pe uuid:='00000000-0000-0000-0000-000000001303'; sup uuid:='00000000-0000-0000-0000-000000001304'; sup_person uuid:=gen_random_uuid(); wo uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid(); eid uuid:=gen_random_uuid(); result jsonb;
BEGIN
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'tecnico','active'),(sup,o,'jefe_mantencion','active');
 INSERT INTO people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active'),(sup_person,o,sup,'active');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours) VALUES(wo,o,a,pe,asset,'general','in_progress','idle',1);
 INSERT INTO work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES(o,wo,'none',0);
 INSERT INTO work_order_close_delegations(organization_id,work_order_id,supervisor_profile_id,authorized_at,expires_at) VALUES(o,wo,sup,now()-interval '1 hour',now()+interval '1 hour');
 SET LOCAL ROLE service_role;
 PERFORM set_config('mb09.actor',a::text,true);
 PERFORM public.motil_commit_work_order_photo_v2(o,wo,eid,o::text||'/'||wo::text||'/'||eid::text||'.jpg','fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct');
 PERFORM set_config('mb09.actor',sup::text,true);
 result:=public.motil_declare_fluid_closure_v2(o,wo,false,'not_applicable',NULL,false);
 IF result->>'declared_by_closure_supervisor'<>'true' THEN RAISE EXCEPTION 'delegate authorization failed under service role'; END IF;
 result:=public.motil_close_work_order_preview_v1(o,wo,gen_random_uuid(),0);
 IF result->>'idempotent'<>'false' THEN RAISE EXCEPTION 'service role receipt invalid'; END IF;
 RESET ROLE;
 IF (SELECT closed_by FROM maintenance_work_orders WHERE id=wo) IS DISTINCT FROM sup THEN RAISE EXCEPTION 'wrong closing actor'; END IF;
END;$role$;
