-- MB-11 REVIEW ONLY; requires MB-10 execution writer lock. No production deployment.
BEGIN;
-- MB-12: canonical start admission; readiness is intentionally narrower than close-readiness.
-- VOLATILE ensures a fresh read-committed query snapshot after the per-person lock.
CREATE OR REPLACE FUNCTION public.motil_assert_start_admission_preview_v1(
 p_org uuid,p_ot uuid,p_assignee uuid,p_asset uuid,p_work_type text,p_schedule date,p_status_start boolean)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=public,pg_temp AS $admit$
BEGIN
 IF p_status_start AND lower(coalesce(p_work_type,''))<>'general' AND p_asset IS NULL THEN
   RAISE EXCEPTION 'START_ASSET_REQUIRED' USING ERRCODE='55000';
 END IF;
 IF p_assignee IS NULL THEN RAISE EXCEPTION 'START_ASSIGNEE_REQUIRED' USING ERRCODE='55000'; END IF;
 IF p_status_start AND lower(coalesce(p_work_type,''))<>'emergency' AND p_schedule IS NULL THEN
   RAISE EXCEPTION 'START_SCHEDULE_REQUIRED' USING ERRCODE='55000';
 END IF;
 -- All status-start and timer-running writers enter this same gate.
 -- Lock by canonical assignee after the target OT; do not lock other OT rows.
 PERFORM pg_advisory_xact_lock(hashtextextended('motil-start:'||p_org::text||':'||p_assignee::text,0));
 IF EXISTS(SELECT 1 FROM public.maintenance_work_orders other
    WHERE other.organization_id=p_org AND other.assigned_person_id=p_assignee
      AND other.id<>p_ot AND other.timer_status='running') THEN
   IF p_status_start THEN RAISE EXCEPTION 'START_OTHER_TIMER_RUNNING' USING ERRCODE='55000';
   ELSE RAISE EXCEPTION 'START_OTHER_TIMER_RUNNING' USING ERRCODE='23505'; END IF;
 END IF;
END;$admit$;
REVOKE ALL ON FUNCTION public.motil_assert_start_admission_preview_v1(uuid,uuid,uuid,uuid,text,date,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_assert_start_admission_preview_v1(uuid,uuid,uuid,uuid,text,date,boolean) TO service_role;

-- Review-only guard; install atomically with the field candidate and other
-- writer review SQL in a disposable DB. Existing supervisor terminal reopening
-- and non-operational history imports are outside start admission.
CREATE OR REPLACE FUNCTION public.motil_gate_start_admission_preview_v1()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=public,pg_temp AS $gate$
DECLARE status_start boolean; timer_start boolean;
BEGIN
 IF OLD.created_by IS NULL OR lower(coalesce(OLD.status,'')) NOT IN ('open','assigned','pending','planned','in_progress','paused') THEN RETURN NEW; END IF;
 status_start:=lower(coalesce(NEW.status,''))='in_progress' AND lower(coalesce(OLD.status,''))<>'in_progress';
 timer_start:=NEW.timer_status='running' AND (OLD.timer_status IS DISTINCT FROM 'running' OR NEW.assigned_person_id IS DISTINCT FROM OLD.assigned_person_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id);
 IF status_start OR timer_start THEN
   PERFORM public.motil_assert_start_admission_preview_v1(NEW.organization_id,NEW.id,NEW.assigned_person_id,NEW.canonical_asset_id,NEW.work_type,NEW.scheduled_date,status_start);
 END IF;
 RETURN NEW;
END;$gate$;
REVOKE ALL ON FUNCTION public.motil_gate_start_admission_preview_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_gate_start_admission_preview_v1() TO service_role;
CREATE TRIGGER motil_gate_start_admission_preview_v1
 BEFORE UPDATE OF status,timer_status,assigned_person_id,organization_id ON public.maintenance_work_orders
 FOR EACH ROW EXECUTE FUNCTION public.motil_gate_start_admission_preview_v1();
CREATE OR REPLACE FUNCTION public.motil_field_action_preview_v2(p_org uuid,p_ot uuid,p_person uuid,p_action text,p_expected_status text,p_note text DEFAULT NULL,p_started_at timestamptz DEFAULT NULL,p_ended_at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $f$
DECLARE w public.maintenance_work_orders%ROWTYPE; a uuid; pe public.people%ROWTYPE; ids uuid[]; labor_id uuid; h numeric; ts timestamptz; et text; source_id text; source_name text:='maintenance_work_orders'; msg text;
BEGIN
 a:=public.motil_lock_execution_writer_v1(p_org,p_ot);
 ts:=clock_timestamp();
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE id=p_ot AND organization_id=p_org FOR UPDATE;
 SELECT array_agg(q.id) INTO ids FROM (SELECT p.id FROM public.people p WHERE p.organization_id=p_org AND p.employment_status='active' AND (p.profile_id=a OR p.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY p.id LIMIT 2 FOR SHARE) q;
 IF cardinality(ids) IS DISTINCT FROM 1 OR ids[1] IS DISTINCT FROM p_person OR w.assigned_person_id IS DISTINCT FROM p_person THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT pe FROM public.people WHERE id=p_person AND organization_id=p_org FOR SHARE;
 IF w.status IS DISTINCT FROM p_expected_status THEN RAISE EXCEPTION 'CLOSE_ORDER_CHANGED' USING ERRCODE='55000'; END IF;
 source_id:=p_ot::text;
 CASE p_action
 WHEN 'start' THEN
  PERFORM public.motil_assert_start_admission_preview_v1(p_org,p_ot,w.assigned_person_id,w.canonical_asset_id,w.work_type,w.scheduled_date,true);
  IF w.status='in_progress' THEN RETURN jsonb_build_object('ok',true,'status','in_progress'); END IF;
  UPDATE public.maintenance_work_orders SET status='in_progress',start_date=coalesce(w.start_date,ts AT TIME ZONE 'UTC'),updated_at=ts AT TIME ZONE 'UTC' WHERE id=p_ot AND organization_id=p_org;
  et:='field_started'; msg:='Trabajo iniciado en terreno.';
 WHEN 'note' THEN
  msg:=nullif(btrim(p_note),''); IF msg IS NULL THEN RAISE EXCEPTION 'FIELD_NOTE_REQUIRED' USING ERRCODE='22023'; END IF; et:='field_note';
 WHEN 'labor' THEN
  IF w.canonical_asset_id IS NULL OR p_started_at IS NULL OR p_ended_at IS NULL OR NOT isfinite(p_started_at) OR NOT isfinite(p_ended_at) OR p_ended_at<=p_started_at OR p_ended_at-p_started_at>interval '24 hours' THEN RAISE EXCEPTION 'FIELD_LABOR_INVALID' USING ERRCODE='22023'; END IF;
  INSERT INTO public.work_order_labor_entries(organization_id,work_order_id,canonical_asset_id,technician_id,technician_name,started_at,ended_at,hourly_cost,notes,created_by)
  VALUES(p_org,p_ot,w.canonical_asset_id,p_person,pe.full_name,p_started_at,p_ended_at,0,nullif(btrim(p_note),''),a) RETURNING id,hours INTO labor_id,h;
  et:='labor_logged'; ts:=p_ended_at; source_id:=labor_id::text; source_name:='work_order_labor_entries'; msg:='Mano de obra registrada: '||h::text||' h.';
 ELSE RAISE EXCEPTION 'FIELD_ACTION_INVALID' USING ERRCODE='22023'; END CASE;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,et,ts,a,pe.full_name,source_name,source_id,msg,'{}');
 RETURN jsonb_strip_nulls(jsonb_build_object('ok',true,'status',CASE WHEN p_action='start' THEN 'in_progress' END,'laborId',labor_id,'hours',h));
END;$f$;
REVOKE ALL ON FUNCTION public.motil_field_action_preview_v2(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_field_action_preview_v2(uuid,uuid,uuid,text,text,text,timestamptz,timestamptz) TO service_role;
-- Module writer retains ED access and requires an assigned identity for technicians.
CREATE OR REPLACE FUNCTION public.motil_add_work_order_labor_preview_v2(p_org uuid,p_ot uuid,p_worker uuid,p_hours numeric,p_hourly_cost numeric,p_notes text DEFAULT NULL)
RETURNS public.work_order_labor_entries LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $l$
DECLARE a uuid; w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; pe public.people%ROWTYPE; entry public.work_order_labor_entries%ROWTYPE; started timestamptz; ended timestamptz;
BEGIN
 a:=public.motil_lock_execution_writer_v1(p_org,p_ot);
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 SELECT * INTO STRICT p FROM public.profiles WHERE id=a AND organization_id=p_org FOR SHARE;
 IF NOT (coalesce(p.role IN ('admin','superadmin','super_admin'),false) OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO pe FROM public.people WHERE id=p_worker AND organization_id=p_org AND employment_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LABOR_WORKER_INVALID' USING ERRCODE='22023'; END IF;
 IF w.canonical_asset_id IS NULL OR p_hours IS NULL OR p_hours<=0 OR p_hours::text IN ('NaN','Infinity','-Infinity') OR p_hourly_cost IS NULL OR p_hourly_cost<0 OR p_hourly_cost::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'FIELD_LABOR_INVALID' USING ERRCODE='22023'; END IF;
 started:=clock_timestamp();
 ended:=started+make_interval(secs=>(p_hours*3600)::double precision);
 IF ended<=started OR NOT isfinite(ended) THEN RAISE EXCEPTION 'FIELD_LABOR_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.work_order_labor_entries(organization_id,work_order_id,canonical_asset_id,technician_id,technician_name,started_at,ended_at,hourly_cost,notes,created_by)
 VALUES(p_org,p_ot,w.canonical_asset_id,pe.id,pe.full_name,started,ended,p_hourly_cost,p_notes,a) RETURNING * INTO entry;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'labor_added',started,a,CASE WHEN pe.profile_id=a THEN pe.full_name ELSE NULL END,'work_order_labor_entries',entry.id::text,'Mano de obra registrada',jsonb_build_object('hours',entry.hours,'hourly_cost',p_hourly_cost,'total',entry.hours*p_hourly_cost));
 RETURN entry;
END;$l$;
REVOKE ALL ON FUNCTION public.motil_add_work_order_labor_preview_v2(uuid,uuid,uuid,numeric,numeric,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_add_work_order_labor_preview_v2(uuid,uuid,uuid,numeric,numeric,text) TO service_role;
COMMIT;
