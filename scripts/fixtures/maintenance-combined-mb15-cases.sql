-- Native disposable-only QA: synthetic records. No real organizational data.
DO $test$
DECLARE f text; r text; tbl text; ready boolean;
BEGIN
 FOREACH f IN ARRAY ARRAY['motil_atomic_close_preview_ready_v1','motil_assignment_preview_ready_v2','motil_asset_identity_preview_ready_v1','motil_standard_plan_apply_preview_ready_v1','motil_standard_plan_authoring_preview_ready_v1','motil_preventive_generation_preview_ready_v1','motil_lifecycle_preview_ready_v2','motil_planning_preview_ready_v1','motil_timer_writer_preview_ready_v1','motil_offline_note_preview_ready_v1'] LOOP
  EXECUTE format('SELECT public.%I()',f) INTO ready;
  IF ready IS DISTINCT FROM false THEN RAISE EXCEPTION 'readiness bypass %',f;END IF;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  FOREACH tbl IN ARRAY ARRAY['maintenance_standard_job_plans','maintenance_standard_job_plan_steps','maintenance_standard_job_plan_materials','maintenance_standard_job_plan_applications','work_order_standard_plan_step_executions','preventive_maintenance_schedules','work_order_closure_cost_snapshots'] LOOP
   IF has_table_privilege(r,'public.'||tbl,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') OR has_any_column_privilege(r,'public.'||tbl,'INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'direct privilege survived % %',r,tbl;END IF;
  END LOOP;
 END LOOP;
 RAISE WARNING 'MB15 PASS false readiness and seven-table table/column ACL fence';
END;$test$;
-- A role-level attempt must actually fail before the fixture enables anything.
SET ROLE service_role;
DO $test$
BEGIN
 BEGIN PERFORM public.motil_apply_standard_plan_preview_v1(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid());RAISE EXCEPTION 'apply marker bypass';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_PREVIEW_UNAVAILABLE' THEN RAISE;END IF;END;
 BEGIN PERFORM public.motil_complete_standard_plan_step_preview_v2(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),NULL);RAISE EXCEPTION 'step marker bypass';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_PREVIEW_UNAVAILABLE' THEN RAISE;END IF;END;
 BEGIN UPDATE public.preventive_maintenance_schedules SET enabled=false;RAISE EXCEPTION 'service direct schedule update';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN DELETE FROM public.maintenance_work_orders;RAISE EXCEPTION 'service direct OT delete';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN UPDATE public.work_order_closure_cost_snapshots SET total_cost=0;RAISE EXCEPTION 'service direct closure snapshot update';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN UPDATE public.maintenance_standard_job_plan_steps SET title='forbidden';RAISE EXCEPTION 'service direct plan update';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.apply_maintenance_feedback_change(gen_random_uuid(),gen_random_uuid(),gen_random_uuid());RAISE EXCEPTION 'legacy feedback writable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.complete_work_order_standard_plan_step_v1(gen_random_uuid(),gen_random_uuid(),NULL);RAISE EXCEPTION 'legacy step writable';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RAISE WARNING 'MB15 PASS direct service writes and legacy owner entrypoints denied';
END;$test$;
RESET ROLE;
-- Only in this test fixture; not a deployment authorization.
DO $enable$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['motil_atomic_close_preview_ready_v1','motil_assignment_preview_ready_v2','motil_asset_identity_preview_ready_v1','motil_standard_plan_apply_preview_ready_v1','motil_standard_plan_authoring_preview_ready_v1','motil_preventive_generation_preview_ready_v1','motil_lifecycle_preview_ready_v2','motil_planning_preview_ready_v1','motil_timer_writer_preview_ready_v1','motil_offline_note_preview_ready_v1'] LOOP
  EXECUTE format('CREATE OR REPLACE FUNCTION public.%I() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='''' AS ''SELECT true''',f);
 END LOOP;
END;$enable$;
-- Fixture IDs constant only to persist across SQL sessions and role changes.
INSERT INTO public.cargos(id,name) VALUES('00000000-0000-0000-0000-000000001505','jefe de planificación');
INSERT INTO public.profiles(id,organization_id,role,status,cargo_id,full_name) VALUES('00000000-0000-0000-0000-000000001502','00000000-0000-0000-0000-000000001501','admin','active','00000000-0000-0000-0000-000000001505','QA operator');
INSERT INTO public.people(id,organization_id,profile_id,employment_status,full_name) VALUES('00000000-0000-0000-0000-000000001503','00000000-0000-0000-0000-000000001501','00000000-0000-0000-0000-000000001502','active','QA operator');
INSERT INTO auth.users(id) VALUES('00000000-0000-0000-0000-000000001502');
INSERT INTO public.user_roles(user_id,organization_id,role) VALUES('00000000-0000-0000-0000-000000001502','00000000-0000-0000-0000-000000001501','admin');
INSERT INTO canonical.assets(id,organization_id,asset_code,name,is_active,validation_status,location,source_hash) VALUES('00000000-0000-0000-0000-000000001504','00000000-0000-0000-0000-000000001501','QA-ASSET','Synthetic equipment',true,'valid','Don Jaime','synthetic');
INSERT INTO public.canonical_assets_current(id,organization_id,location,is_active) VALUES('00000000-0000-0000-0000-000000001504','00000000-0000-0000-0000-000000001501','Don Jaime',true);
INSERT INTO canonical.products(id,organization_id,product_code,name,is_active) VALUES('00000000-0000-0000-0000-000000001506','00000000-0000-0000-0000-000000001501','QA-PART','Synthetic part',true);
INSERT INTO public.canonical_inventory_current VALUES('00000000-0000-0000-0000-000000001506','00000000-0000-0000-0000-000000001501',10,current_date,'valid');
INSERT INTO public.maintenance_work_orders(id,organization_id,created_by,asset_id,canonical_asset_id,work_type,status,timer_status,scheduled_date,root_cause,preventive_actions) VALUES('00000000-0000-0000-0000-000000001507','00000000-0000-0000-0000-000000001501','00000000-0000-0000-0000-000000001502','00000000-0000-0000-0000-000000001504',NULL,'corrective','planned','idle',current_date,'fixture cause','fixture action');
SET ROLE service_role;
SELECT set_config('mb09.actor','00000000-0000-0000-0000-000000001502',false);
DO $test$
DECLARE org uuid:='00000000-0000-0000-0000-000000001501'; a uuid:='00000000-0000-0000-0000-000000001502'; pe uuid:='00000000-0000-0000-0000-000000001503'; asset uuid:='00000000-0000-0000-0000-000000001504'; ot uuid:='00000000-0000-0000-0000-000000001507'; sched uuid; plan uuid; step uuid; receipt jsonb; expected jsonb;
BEGIN
 BEGIN UPDATE public.maintenance_work_orders SET canonical_asset_id=asset WHERE id=ot;RAISE EXCEPTION 'identity direct update allowed';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'ASSET_IDENTITY_RPC_REQUIRED' THEN RAISE;END IF;END;
 expected:=public.mb14_expected(ot);
 receipt:=public.motil_resolve_missing_work_order_asset_identity_preview_v2(org,ot,asset,gen_random_uuid(),expected,'existing_canonical_reference','canonical.assets/'||asset::text,'Verified synthetic fixture');
 IF receipt->>'canonical_asset_id' IS DISTINCT FROM asset::text THEN RAISE EXCEPTION 'resolution failed';END IF;
 BEGIN UPDATE public.maintenance_work_orders SET status='in_progress' WHERE id=ot;RAISE EXCEPTION 'direct state update allowed';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'MOTIL_PARENT_RPC_REQUIRED' THEN RAISE;END IF;END;
 BEGIN UPDATE public.maintenance_work_orders SET assigned_person_id=pe WHERE id=ot;RAISE EXCEPTION 'assignment direct update allowed';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'ASSIGNMENT_RPC_REQUIRED' THEN RAISE;END IF;END;
 receipt:=public.motil_assign_work_order_person_preview_v2(org,ot,pe,public.fixture_assignment_expected(ot));
 IF receipt->'data'->>'assigned_person_id' IS DISTINCT FROM pe::text THEN RAISE EXCEPTION 'assignment failed';END IF;
 RAISE WARNING 'MB15 PASS asset resolution and assignment share guarded parent';
 sched:=public.motil_create_preventive_schedule_preview_v2(org,a,asset,'Synthetic 100h',NULL,NULL,100,current_date,1,'medium');
 receipt:=public.motil_set_preventive_schedule_enabled_preview_v2(org,a,sched,true,false);
 IF receipt->>'unchanged'<>'false' THEN RAISE EXCEPTION 'toggle failed';END IF;
 receipt:=public.motil_set_preventive_schedule_enabled_preview_v2(org,a,sched,true,false);
 IF receipt->>'unchanged'<>'true' THEN RAISE EXCEPTION 'toggle replay changed state';END IF;
 PERFORM public.motil_set_preventive_schedule_enabled_preview_v2(org,a,sched,false,true);
 plan:=public.motil_propose_schedule_plan_preview_v1(org,sched,a);
 BEGIN PERFORM public.motil_change_standard_plan_status_preview_v1(org,a,plan,'approved','mant_operaciones');RAISE EXCEPTION 'empty plan approved';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'STANDARD_PLAN_EMPTY' THEN RAISE;END IF;END;
 step:=public.motil_add_standard_plan_step_preview_v1(org,a,plan,'Synthetic step',NULL,NULL,NULL,5);
 PERFORM public.motil_add_standard_plan_material_preview_v1(org,a,plan,'QA-PART',2,NULL,NULL);
 PERFORM public.motil_change_standard_plan_status_preview_v1(org,a,plan,'approved','mant_operaciones');
 IF NOT EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_applications WHERE preventive_schedule_id=sched AND plan_id=plan AND status='active') THEN RAISE EXCEPTION 'approval did not activate schedule';END IF;
 BEGIN PERFORM public.motil_add_standard_plan_step_preview_v1(org,a,plan,'Late edit',NULL,NULL,NULL,NULL);RAISE EXCEPTION 'approved plan mutated';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'STANDARD_PLAN_NOT_DRAFT' THEN RAISE;END IF;END;
 receipt:=public.motil_apply_standard_plan_preview_v1(org,ot,plan,a);
 IF receipt->>'createdRequirements'<>'1' THEN RAISE EXCEPTION 'plan requirement missing';END IF;
 receipt:=public.motil_apply_standard_plan_preview_v1(org,ot,plan,a);
 IF receipt->>'createdRequirements'<>'0' THEN RAISE EXCEPTION 'duplicate plan requirements';END IF;
 PERFORM set_config('fixture.mb15.schedule',sched::text,false);PERFORM set_config('fixture.mb15.plan',plan::text,false);PERFORM set_config('fixture.mb15.step',step::text,false);
 RAISE WARNING 'MB15 PASS proposal, exact canonical material, approval, schedule association, idempotent OT application';
END;$test$;
RESET ROLE;
-- Model the hourly due view input (not live telemetry).
INSERT INTO public.preventive_maintenance_hour_status_v1(organization_id,schedule_id,hour_status) VALUES('00000000-0000-0000-0000-000000001501',current_setting('fixture.mb15.schedule')::uuid,'overdue');
SET ROLE service_role;
DO $test$
DECLARE org uuid:='00000000-0000-0000-0000-000000001501'; a uuid:='00000000-0000-0000-0000-000000001502'; pe uuid:='00000000-0000-0000-0000-000000001503'; sched uuid:=current_setting('fixture.mb15.schedule')::uuid; step uuid:=current_setting('fixture.mb15.step')::uuid; ot uuid; receipt jsonb; evidence uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
BEGIN
 receipt:=public.motil_generate_preventive_preview_v1(org,sched,a,pe,true);
 ot:=(receipt->>'workOrderId')::uuid;
 IF receipt->>'createdRequirements'<>'1' OR receipt->>'planApplied'<>'true' THEN RAISE EXCEPTION 'generation not atomic';END IF;
 receipt:=public.motil_generate_preventive_preview_v1(org,sched,a,pe,true);
 IF receipt->>'workOrderId' IS DISTINCT FROM ot::text OR receipt->>'existing'<>'true' OR receipt->>'createdRequirements'<>'0' THEN RAISE EXCEPTION 'generation replay failed';END IF;
 BEGIN PERFORM public.motil_set_preventive_schedule_enabled_preview_v2(org,a,sched,true,false);RAISE EXCEPTION 'active pointer disabled';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'PREVENTIVE_LINK_REVIEW_REQUIRED' THEN RAISE;END IF;END;
 PERFORM public.motil_field_action_preview_v2(org,ot,pe,'start','planned',NULL,NULL,NULL);
 PERFORM public.update_work_order_timer(org,ot,'play',a,'QA operator',NULL);
 PERFORM public.update_work_order_timer(org,ot,'pause',a,'QA operator','Fixture pause');
 PERFORM public.update_work_order_timer(org,ot,'terminate',a,'QA operator','Fixture end');
 PERFORM public.motil_complete_standard_plan_step_preview_v2(org,ot,step,'fixture completed');
 PERFORM public.motil_record_runtime_evidence_preview_v2(org,ot,123,now(),NULL,'fixture reading');
 PERFORM public.motil_append_offline_note_preview_v1(org,ot,gen_random_uuid()::text,'fixture note',now()::text);
 PERFORM public.motil_commit_work_order_photo_v2(org,ot,evidence,org::text||'/'||ot::text||'/'||evidence::text||'.jpg','fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct');
 PERFORM public.motil_declare_fluid_closure_v2(org,ot,false,'not_applicable',NULL,false);
 BEGIN PERFORM public.motil_close_work_order_preview_v1(org,ot,req,0);RAISE EXCEPTION 'missing migration gate bypass';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_SCHEMA_RECONCILIATION_REQUIRED' THEN RAISE;END IF;END;
 IF (SELECT generated_work_order_id FROM public.preventive_maintenance_schedules WHERE id=sched) IS DISTINCT FROM ot OR (SELECT status FROM public.maintenance_work_orders WHERE id=ot)<>'in_progress' THEN RAISE EXCEPTION 'blocked closure mutated schedule';END IF;
 PERFORM set_config('fixture.mb15.hour_ot',ot::text,false);PERFORM set_config('fixture.mb15.close_req',req::text,false);
 RAISE WARNING 'MB15 PASS generation replay, active schedule guard, step runtime note photo fluid and missing migration gate';
END;$test$;
RESET ROLE;
-- Supply explicitly synthetic cost-view values and recorded duration/cause;
-- the actual cost view and migration ledger are deliberately not emulated.
UPDATE public.maintenance_work_orders SET actual_duration_hours=1,root_cause='fixture preventive evidence',preventive_actions='fixture performed' WHERE id=current_setting('fixture.mb15.hour_ot')::uuid;
INSERT INTO public.work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES('00000000-0000-0000-0000-000000001501',current_setting('fixture.mb15.hour_ot')::uuid,'none',0);
-- Fixture-only marker for mechanics of the pending scheduled close; we already proved
-- its absence fails closed. The actual production view/migration requires separate approval.
CREATE FUNCTION public.motil_scheduled_preventive_close_ready_v1() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
SET ROLE service_role;
DO $test$
DECLARE org uuid:='00000000-0000-0000-0000-000000001501'; a uuid:='00000000-0000-0000-0000-000000001502'; sched uuid:=current_setting('fixture.mb15.schedule')::uuid; ot uuid:=current_setting('fixture.mb15.hour_ot')::uuid; req uuid:=current_setting('fixture.mb15.close_req')::uuid; step uuid:=current_setting('fixture.mb15.step')::uuid; receipt jsonb; before_snapshot jsonb; eventid text;
BEGIN
 receipt:=public.motil_close_work_order_preview_v1(org,ot,req,0); eventid:=receipt->>'event_id';
 IF receipt->>'idempotent'<>'false' OR (SELECT status FROM public.maintenance_work_orders WHERE id=ot)<>'completed' THEN RAISE EXCEPTION 'atomic close failed';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.preventive_maintenance_schedules WHERE id=sched AND generated_work_order_id IS NULL AND last_executed_meter=123 AND next_due_meter=223) THEN RAISE EXCEPTION 'actual hour trigger did not advance';END IF;
 IF (SELECT count(*) FROM public.work_order_events WHERE work_order_id=ot AND event_type='preventive_hour_cycle_advanced')<>1 THEN RAISE EXCEPTION 'hour recurrence receipt duplicated';END IF;
 SELECT to_jsonb(s) INTO before_snapshot FROM public.work_order_closure_cost_snapshots s WHERE work_order_id=ot;
 receipt:=public.motil_close_work_order_preview_v1(org,ot,req,0);
 IF receipt->>'idempotent'<>'true' OR receipt->>'event_id' IS DISTINCT FROM eventid THEN RAISE EXCEPTION 'closure replay wrong';END IF;
 BEGIN PERFORM public.motil_complete_standard_plan_step_preview_v2(org,ot,step,'late');RAISE EXCEPTION 'terminal step mutation';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE;END IF;END;
 IF before_snapshot IS DISTINCT FROM (SELECT to_jsonb(s) FROM public.work_order_closure_cost_snapshots s WHERE work_order_id=ot) THEN RAISE EXCEPTION 'snapshot changed';END IF;
 RAISE WARNING 'MB15 PASS atomic close, exact real hour trigger, immutable snapshot and replay (fixture-only scheduled marker)';
END;$test$;
RESET ROLE;
