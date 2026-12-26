-- MB15 REVIEW ONLY. Install only in an empty, isolated, qualified fixture/QA target.
-- Do not apply in production or as an active migration. Readiness remains false.
BEGIN;
DO $schema$
DECLARE r text; n text;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  FOREACH n IN ARRAY ARRAY['public','canonical'] LOOP
   IF has_schema_privilege(r,n,'CREATE') THEN RAISE EXCEPTION 'MB15_UNTRUSTED_SCHEMA_CREATE: % / %',r,n;END IF;
  END LOOP;
 END LOOP;
END;$schema$;
DO $fence$
DECLARE r record; f oid; def text; needle text; replacement text;
BEGIN
 -- Exact candidates tested together. Do not convert a drifting writer into an owner RPC.
 FOR r IN SELECT * FROM (VALUES
 ('public.motil_add_standard_plan_material_preview_v1(uuid,uuid,uuid,text,numeric,text,uuid)','5d92ec3df005eb3af9e9cf8c1fcfbcfc'),
 ('public.motil_add_standard_plan_step_preview_v1(uuid,uuid,uuid,text,text,text,text,numeric)','0aca22a198c3cd467af53e71efadc719'),
 ('public.motil_apply_standard_plan_preview_v1(uuid,uuid,uuid,uuid)','a1e59602b8f21cb2fc6c356571340ed5'),
 ('public.motil_apply_standard_plan_schedule_preview_v1(uuid,uuid,uuid,uuid)','8f2916be7dfc48dec291ad62e7265d39'),
 ('public.motil_change_standard_plan_status_preview_v1(uuid,uuid,uuid,text,text)','3538d17cd9fc9a62d7719a60802eb913'),
 ('public.motil_complete_standard_plan_step_preview_v2(uuid,uuid,uuid,text)','b2f0061dec2db9ed0fc1685d2f0e6e8b'),
 ('public.motil_create_standard_plan_preview_v1(uuid,uuid,jsonb)','e94c2fcea76a5c908c6e6a8757daaac0'),
 ('public.motil_propose_schedule_plan_preview_v1(uuid,uuid,uuid)','8787fcb3af5a32a39c060cadea06db3b')
 ) v(signature,fingerprint) LOOP
  f:=to_regprocedure(r.signature);
  IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM r.fingerprint
   OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=f) IS DISTINCT FROM current_user
   OR NOT has_function_privilege('service_role',f,'EXECUTE')
   OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
   THEN RAISE EXCEPTION 'MB15_CANDIDATE_PREIMAGE_CHANGED: %',r.signature; END IF;
  -- The two older entrypoints only had an API-side readiness check.
  IF r.signature LIKE 'public.motil_apply_standard_plan_preview_v1(%' THEN
    def:=pg_get_functiondef(f);needle:='BEGIN';replacement:='BEGIN'||E'\n IF public.motil_standard_plan_apply_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION ''CLOSE_PREVIEW_UNAVAILABLE'' USING ERRCODE=''55000''; END IF;';
    IF length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'MB15_APPLY_PATCH_DRIFT';END IF;
    EXECUTE replace(def,needle,replacement);
  ELSIF r.signature LIKE 'public.motil_complete_standard_plan_step_preview_v2(%' THEN
    def:=pg_get_functiondef(f);needle:='begin';replacement:='begin'||E'\n IF public.motil_atomic_close_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION ''CLOSE_PREVIEW_UNAVAILABLE'' USING ERRCODE=''55000''; END IF;'||E'\n PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_work_order_id,public.current_application_user_id());';
    IF length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'MB15_STEP_PATCH_DRIFT';END IF;
    EXECUTE replace(def,needle,replacement);
  END IF;
  EXECUTE 'ALTER FUNCTION '||r.signature||' SECURITY DEFINER';
  EXECUTE 'REVOKE ALL ON FUNCTION '||r.signature||' FROM PUBLIC,anon,authenticated,service_role';
  EXECUTE 'GRANT EXECUTE ON FUNCTION '||r.signature||' TO service_role';
 END LOOP;
 -- Helpers only run inside reviewed entrypoints; no direct helper transport.
 REVOKE ALL ON FUNCTION public.motil_assert_standard_plan_author_v1(uuid,uuid,text),
 public.motil_assert_standard_plan_draft_v1(uuid,uuid),
 public.motil_preventive_plan_actor_preview_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
END;$fence$;

-- Default-deny the shared execution gates, including the prior timer marker
-- which was true in the separate MB11 test installation.
CREATE OR REPLACE FUNCTION public.motil_timer_writer_preview_ready_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;
DO $shared$
DECLARE r record; f oid; def text; guard text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('public.motil_lock_execution_writer_v1(uuid,uuid)','e1e2303b85a3f944f1db63c5b5af733d',false),
 ('public.motil_lock_work_order_actor_preview_v1(uuid,uuid,boolean,boolean)','dc63b29f3a0caa628eada4aafc5c62bd',false),
 ('public.motil_validate_timer_actor_v1(uuid,uuid,uuid)','fbbd936dbca7e24bf5719dce62b12d06',true),
 ('public.motil_lock_waste_actor_preview_v1(uuid,uuid,text)','e15422c5453214f05bd5d0c3d7978968',false)
 ) v(signature,fingerprint,timer_gate) LOOP
  f:=to_regprocedure(r.signature);
  IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM r.fingerprint THEN RAISE EXCEPTION 'MB15_SHARED_PREIMAGE_CHANGED: %',r.signature;END IF;
  def:=pg_get_functiondef(f);
  guard:='BEGIN'||E'\n IF public.motil_atomic_close_preview_ready_v1() IS DISTINCT FROM true'||CASE WHEN r.timer_gate THEN ' OR public.motil_timer_writer_preview_ready_v1() IS DISTINCT FROM true' ELSE '' END||' THEN RAISE EXCEPTION ''CLOSE_PREVIEW_UNAVAILABLE'' USING ERRCODE=''55000''; END IF;';
  -- Replace first outer BEGIN only: timer has a nested exception block.
  IF strpos(def,E'\nBEGIN\n')=0 THEN RAISE EXCEPTION 'MB15_SHARED_PATCH_DRIFT';END IF;
  def:=overlay(def placing E'\n'||guard||E'\n' from strpos(def,E'\nBEGIN\n') for length(E'\nBEGIN\n'));
  EXECUTE def;
 END LOOP;
 FOR r IN SELECT * FROM (VALUES
 ('public.motil_change_work_order_support_preview_v2(uuid,uuid,text,uuid,text)','b11554be9e6a826d50e20ad8433f1812'),
 ('public.motil_field_action_preview_v2(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz)','3ef542afea19c5e11239eafa8895afdd'),
 ('public.reconcile_stale_work_order_timer(uuid,uuid,timestamptz,timestamptz,uuid,text,text)','5856b41ed48a77890aae49833d6de7fd'),
 ('public.switch_work_order_timer(uuid,uuid,uuid,uuid,text,text)','76c74e8bd01cc607f05481a6485ed713'),
 ('public.update_work_order_timer(uuid,uuid,text,uuid,text,text)','23b77f3af51553fc3850fbcd2ebcb918')
 ) v(signature,fingerprint) LOOP
  f:=to_regprocedure(r.signature);
  IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM r.fingerprint
    OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=f) IS DISTINCT FROM current_user
    OR NOT has_function_privilege('service_role',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE')
  THEN RAISE EXCEPTION 'MB15_PARENT_WRITER_PREIMAGE_CHANGED: %',r.signature;END IF;
  EXECUTE 'ALTER FUNCTION '||r.signature||' SECURITY DEFINER';
 END LOOP;
END;$shared$;

-- Guard the parent status/evidence fields from direct service updates. New
-- inserts, legacy cost mirror, child ledger writers and DBA paths are not
-- falsely certified by this trigger.
CREATE OR REPLACE FUNCTION public.motil_gate_execution_parent_mb15() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE trusted_owner name;
BEGIN
 IF OLD.organization_id IS DISTINCT FROM NEW.organization_id OR OLD.created_by IS DISTINCT FROM NEW.created_by THEN RAISE EXCEPTION 'MOTIL_PARENT_IDENTITY_IMMUTABLE' USING ERRCODE='55000';END IF;
 IF ROW(OLD.status,OLD.timer_status,OLD.timer_start_time,OLD.total_timer_seconds,OLD.total_timer_minutes,OLD.actual_duration_hours,OLD.start_date,OLD.closed_at,OLD.closed_by,OLD.completion_date,OLD.root_cause,OLD.preventive_actions,OLD.support_people,OLD.scheduled_date,OLD.cost_center_id,OLD.meter_reading,OLD.meter_exit_reading,OLD.meter_unit,OLD.title,OLD.description,OLD.priority,OLD.work_type,OLD.planned_duration_hours)
 IS NOT DISTINCT FROM ROW(NEW.status,NEW.timer_status,NEW.timer_start_time,NEW.total_timer_seconds,NEW.total_timer_minutes,NEW.actual_duration_hours,NEW.start_date,NEW.closed_at,NEW.closed_by,NEW.completion_date,NEW.root_cause,NEW.preventive_actions,NEW.support_people,NEW.scheduled_date,NEW.cost_center_id,NEW.meter_reading,NEW.meter_exit_reading,NEW.meter_unit,NEW.title,NEW.description,NEW.priority,NEW.work_type,NEW.planned_duration_hours) THEN RETURN NEW;END IF;
 SELECT pg_get_userbyid(proowner) INTO trusted_owner FROM pg_proc WHERE oid=to_regprocedure('public.motil_close_work_order_preview_v1(uuid,uuid,uuid,integer)');
 IF trusted_owner IS NULL OR current_user IS DISTINCT FROM trusted_owner THEN RAISE EXCEPTION 'MOTIL_PARENT_RPC_REQUIRED' USING ERRCODE='42501';END IF;
 RETURN NEW;
END;$fn$;
REVOKE ALL ON FUNCTION public.motil_gate_execution_parent_mb15() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER motil_gate_execution_parent_mb15 BEFORE UPDATE OF status,timer_status,timer_start_time,total_timer_seconds,total_timer_minutes,actual_duration_hours,start_date,closed_at,closed_by,completion_date,root_cause,preventive_actions,support_people,scheduled_date,cost_center_id,meter_reading,meter_exit_reading,meter_unit,organization_id,created_by,title,description,priority,work_type,planned_duration_hours ON public.maintenance_work_orders FOR EACH ROW EXECUTE FUNCTION public.motil_gate_execution_parent_mb15();

REVOKE DELETE,TRUNCATE,TRIGGER ON public.maintenance_work_orders FROM PUBLIC,anon,authenticated,service_role;
DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP IF has_table_privilege(r,'public.maintenance_work_orders','DELETE,TRUNCATE,TRIGGER') THEN RAISE EXCEPTION 'MB15_PARENT_DELETE_PRIVILEGE_REMAINS: %',r;END IF;END LOOP;END $$;

-- This schedule creation/toggle transport replaces direct service DML in the reviewed editor.
-- Bulk import and preventive feedback are excluded until their own atomic reconciliation is qualified.
CREATE OR REPLACE FUNCTION public.motil_create_preventive_schedule_preview_v2(
 p_org uuid,p_actor uuid,p_asset uuid,p_task text,p_description text,p_days integer,p_hours numeric,p_next date,p_duration numeric,p_priority text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $fn$
DECLARE c text; location_name text; site text; result uuid;
BEGIN
 IF public.motil_preventive_generation_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 c:=public.motil_preventive_creator_preview_v1(p_org,p_actor);
 IF p_asset IS NULL OR nullif(btrim(p_task),'') IS NULL OR length(p_task)>250 OR p_next IS NULL OR NOT isfinite(p_next)
  OR (p_days IS NULL AND p_hours IS NULL) OR p_days<=0 OR p_hours<=0 OR p_hours::text IN ('NaN','Infinity','-Infinity')
  OR p_duration<0 OR p_duration::text IN ('NaN','Infinity','-Infinity') OR p_priority IS NULL OR p_priority NOT IN ('low','medium','high','critical')
 THEN RAISE EXCEPTION 'PREVENTIVE_SCHEDULE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT lower(regexp_replace(btrim(coalesce(location,'')),'^mina[[:space:]]+','','i')) INTO location_name
 FROM canonical.assets WHERE organization_id=p_org AND id=p_asset AND is_active=true AND validation_status IN ('valid','warning') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_ASSET_INVALID' USING ERRCODE='42501'; END IF;
 site:=CASE c WHEN 'jefe de taller mina don jaime' THEN 'don jaime' WHEN 'jefe de taller mina san pedro' THEN 'san pedro' WHEN 'jefe de taller mina peumo' THEN 'peumo' END;
 IF site IS NOT NULL AND location_name IS DISTINCT FROM site THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501';END IF;
 INSERT INTO public.preventive_maintenance_schedules(organization_id,asset_id,canonical_asset_id,task_name,description,frequency_days,frequency_hours,next_scheduled_date,estimated_duration_hours,priority,enabled)
 VALUES(p_org,p_asset,p_asset,btrim(p_task),nullif(btrim(p_description),''),p_days,p_hours,p_next,p_duration,p_priority,true) RETURNING id INTO result;
 RETURN result;
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_set_preventive_schedule_enabled_preview_v2(p_org uuid,p_actor uuid,p_schedule uuid,p_expected boolean,p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $fn$
DECLARE s public.preventive_maintenance_schedules%ROWTYPE; prior_ot uuid; w public.maintenance_work_orders%ROWTYPE;
BEGIN
 IF public.motil_preventive_generation_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF p_expected IS NULL OR p_enabled IS NULL OR p_expected IS NOT DISTINCT FROM p_enabled THEN RAISE EXCEPTION 'PREVENTIVE_SCHEDULE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM public.motil_preventive_creator_preview_v1(p_org,p_actor);
 SELECT generated_work_order_id INTO prior_ot FROM public.preventive_maintenance_schedules WHERE organization_id=p_org AND id=p_schedule;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_SCOPE_DENIED' USING ERRCODE='42501';END IF;
 IF prior_ot IS NOT NULL THEN
  SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=prior_ot FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_LINK_INVALID' USING ERRCODE='55000';END IF;
 END IF;
 PERFORM public.motil_preventive_plan_actor_preview_v1(p_org,p_actor,p_schedule);
 SELECT * INTO STRICT s FROM public.preventive_maintenance_schedules WHERE organization_id=p_org AND id=p_schedule FOR UPDATE;
 IF s.generated_work_order_id IS DISTINCT FROM prior_ot THEN RAISE EXCEPTION 'PREVENTIVE_POINTER_CHANGED' USING ERRCODE='55000';END IF;
 IF s.enabled IS NOT DISTINCT FROM p_enabled THEN RETURN jsonb_build_object('ok',true,'unchanged',true,'enabled',p_enabled); END IF;
 IF s.enabled IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'PREVENTIVE_POINTER_CHANGED' USING ERRCODE='55000'; END IF;
 IF prior_ot IS NOT NULL AND (w.canonical_asset_id IS DISTINCT FROM coalesce(s.canonical_asset_id,s.asset_id) OR coalesce(s.frequency_hours,0)>0 OR lower(coalesce(w.status,'')) NOT IN ('completed','closed','cancelled','canceled')) THEN RAISE EXCEPTION 'PREVENTIVE_LINK_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
 UPDATE public.preventive_maintenance_schedules SET enabled=p_enabled,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE organization_id=p_org AND id=p_schedule;
 RETURN jsonb_build_object('ok',true,'unchanged',false,'enabled',p_enabled);
END;$fn$;
REVOKE ALL ON FUNCTION public.motil_create_preventive_schedule_preview_v2(uuid,uuid,uuid,text,text,integer,numeric,date,numeric,text),public.motil_set_preventive_schedule_enabled_preview_v2(uuid,uuid,uuid,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_create_preventive_schedule_preview_v2(uuid,uuid,uuid,text,text,integer,numeric,date,numeric,text),public.motil_set_preventive_schedule_enabled_preview_v2(uuid,uuid,uuid,boolean,boolean) TO service_role;

-- Close known legacy service entrypoints under verified exact fingerprints.
-- Feedback apply remains excluded: its old preventive branch changes frequency behind an active OT.
DO $legacy$
DECLARE r record; f oid; def text; needle text;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('public.create_work_order_from_schedule(uuid,uuid)','3b7b9a16bcc9ffa21db6bede0955625e'),
 ('public.plan_due_hour_preventive_work_order_v1(uuid)','183c0dcd8e208359b40ba23eb61af51f'),
 ('public.propose_standard_job_plan_from_schedule_v1(uuid)','2dd15a1054b996fe1fbfa0dc3fdc2c07'),
 ('public.add_standard_job_plan_step_v1(uuid,text,text,text,numeric)','7e0f72a065775f0c1836daa51c406d87'),
 ('public.approve_standard_job_plan_v1(uuid)','c05fb76a6f09b8bbd75641ed32a7c3f4'),
 ('public.complete_work_order_standard_plan_step_v1(uuid,uuid,text)','4df8a840b502cf73ff9b1c551706dd59'),
 ('public.apply_maintenance_feedback_change(uuid,uuid,uuid)','958478b287f97c5b55639378e1d295df')
 ) v(signature,fingerprint) LOOP
  f:=to_regprocedure(r.signature);
  IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM r.fingerprint
    OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=f) IS DISTINCT FROM 'postgres'
  THEN RAISE EXCEPTION 'MB15_LEGACY_PREIMAGE_CHANGED: %',r.signature; END IF;
  EXECUTE 'REVOKE EXECUTE ON FUNCTION '||r.signature||' FROM PUBLIC,anon,authenticated,service_role';
  IF has_function_privilege('service_role',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
  THEN RAISE EXCEPTION 'MB15_LEGACY_PRIVILEGE_REMAINS: %',r.signature; END IF;
 END LOOP;
 -- The actual closing trigger remains a privileged trigger, not a callable API.
 f:=to_regprocedure('public.advance_hour_schedule_on_work_order_close_v1()');
 IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM 'c431741265388b44b19e7c2339d76f77'
 OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=f) IS DISTINCT FROM 'postgres'
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.maintenance_work_orders'::regclass AND tgfoid=f AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgname='trg_advance_hour_schedule_on_work_order_close_v1')
 THEN RAISE EXCEPTION 'MB15_HOUR_TRIGGER_PREIMAGE_CHANGED'; END IF;
 def:=pg_get_functiondef(f);
 needle:='where generated_work_order_id=new.id and enabled=true and coalesce(frequency_hours,0)>0';
 IF length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'MB15_HOUR_TRIGGER_PATCH_DRIFT';END IF;
 def:=replace(def,needle,'where generated_work_order_id=new.id and coalesce(frequency_hours,0)>0');
 needle:='if not found then return new; end if;';
 IF length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'MB15_HOUR_TRIGGER_PATCH_DRIFT';END IF;
 def:=replace(def,needle,needle||E'\n  if v_schedule.organization_id is distinct from new.organization_id or v_schedule.canonical_asset_id is distinct from new.canonical_asset_id or v_schedule.enabled is distinct from true then raise exception ''PREVENTIVE_LINK_INVALID'' using errcode=''55000''; end if;');
 needle:='where re.organization_id=new.organization_id and re.work_order_id=new.id;';
 IF length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'MB15_HOUR_TRIGGER_PATCH_DRIFT';END IF;
 def:=replace(def,needle,'where re.organization_id=new.organization_id and re.work_order_id=new.id and re.canonical_asset_id=new.canonical_asset_id;');
 EXECUTE def;
 REVOKE EXECUTE ON FUNCTION public.advance_hour_schedule_on_work_order_close_v1() FROM PUBLIC,anon,authenticated,service_role;
END;$legacy$;
-- Duplicate historical pointers are a hard stop; no automatic cleanup.
CREATE UNIQUE INDEX motil_mb15_one_schedule_per_generated_ot ON public.preventive_maintenance_schedules(generated_work_order_id) WHERE generated_work_order_id IS NOT NULL;

-- OT identity remains immutable after resolution. Initial INSERT uses existing creation lifecycle;
-- this fence covers direct UPDATE including service_role, not arbitrary privileged DBA code.
CREATE OR REPLACE FUNCTION public.motil_gate_asset_identity_preview_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE trusted_owner name;
BEGIN
 IF OLD.asset_id IS NOT DISTINCT FROM NEW.asset_id AND OLD.canonical_asset_id IS NOT DISTINCT FROM NEW.canonical_asset_id THEN RETURN NEW; END IF;
 SELECT pg_get_userbyid(proowner) INTO trusted_owner FROM pg_proc WHERE oid=to_regprocedure('public.motil_resolve_missing_work_order_asset_identity_preview_v2(uuid,uuid,uuid,uuid,jsonb,text,text,text)');
 IF trusted_owner IS NULL OR current_user IS DISTINCT FROM trusted_owner THEN RAISE EXCEPTION 'ASSET_IDENTITY_RPC_REQUIRED' USING ERRCODE='42501'; END IF;
 IF OLD.asset_id IS DISTINCT FROM NEW.asset_id OR OLD.canonical_asset_id IS NOT NULL OR NEW.canonical_asset_id IS NULL THEN RAISE EXCEPTION 'ASSET_IDENTITY_IMMUTABLE' USING ERRCODE='55000';END IF;
 RETURN NEW;
END;$fn$;
REVOKE ALL ON FUNCTION public.motil_gate_asset_identity_preview_v2() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER motil_gate_asset_identity_preview_v2 BEFORE UPDATE OF asset_id,canonical_asset_id ON public.maintenance_work_orders FOR EACH ROW EXECUTE FUNCTION public.motil_gate_asset_identity_preview_v2();

-- Remove table and per-column write grants. Exact allowlisted writer functions
-- retain their owner authority; caller read capability is preserved.
DO $acl$
DECLARE tbl text; oid regclass; cols text; r text; prior boolean;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['maintenance_standard_job_plans','maintenance_standard_job_plan_steps','maintenance_standard_job_plan_materials','maintenance_standard_job_plan_applications','work_order_standard_plan_step_executions','preventive_maintenance_schedules','work_order_closure_cost_snapshots'] LOOP
  oid:=to_regclass('public.'||tbl);
  IF oid IS NULL THEN RAISE EXCEPTION 'MB15_TABLE_MISSING: %',tbl; END IF;
  SELECT string_agg(format('%I',attname),',' ORDER BY attnum) INTO cols FROM pg_attribute WHERE attrelid=oid AND attnum>0 AND NOT attisdropped;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   prior:=has_table_privilege(r,oid,'SELECT');
   EXECUTE format('REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON TABLE public.%I FROM %I',tbl,r);
   EXECUTE format('REVOKE INSERT(%s),UPDATE(%s),REFERENCES(%s) ON TABLE public.%I FROM %I',cols,cols,cols,tbl,r);
   IF current_setting('server_version_num')::int>=170000 THEN EXECUTE format('REVOKE MAINTAIN ON TABLE public.%I FROM %I',tbl,r);END IF;
   IF prior IS DISTINCT FROM has_table_privilege(r,oid,'SELECT') THEN RAISE EXCEPTION 'MB15_READ_ACCESS_CHANGED: %',tbl;END IF;
  END LOOP;
  EXECUTE format('REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON TABLE public.%I FROM PUBLIC',tbl);
  EXECUTE format('REVOKE INSERT(%s),UPDATE(%s),REFERENCES(%s) ON TABLE public.%I FROM PUBLIC',cols,cols,cols,tbl);
  IF current_setting('server_version_num')::int>=170000 THEN EXECUTE format('REVOKE MAINTAIN ON TABLE public.%I FROM PUBLIC',tbl);END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF has_table_privilege(r,oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r,oid,'INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'MB15_WRITE_PRIVILEGE_REMAINS: % / %',tbl,r;END IF;
   IF current_setting('server_version_num')::int>=170000 THEN IF has_table_privilege(r,oid,'MAINTAIN') THEN RAISE EXCEPTION 'MB15_MAINTAIN_PRIVILEGE_REMAINS: % / %',tbl,r;END IF;END IF;
  END LOOP;
 END LOOP;
END;$acl$;
-- Never activate any ready function in this candidate.
COMMIT;
