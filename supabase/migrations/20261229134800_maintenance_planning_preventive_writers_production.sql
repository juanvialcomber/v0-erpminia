CREATE OR REPLACE FUNCTION public.motil_planning_preview_ready_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION public.motil_planning_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_planning_preview_ready_v1() TO service_role;

CREATE OR REPLACE FUNCTION public.motil_planning_actor_preview_v1(p_org uuid,p_mode text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $auth$
DECLARE a uuid:=public.current_application_user_id(); p public.profiles%ROWTYPE; cargo_name text; ids uuid[]; v_module_key text; admin_role boolean;
BEGIN
 IF public.motil_planning_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF p_mode IS NULL OR p_mode NOT IN ('replan','window') THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM public.profiles WHERE organization_id=p_org AND id=a FOR SHARE;
 IF NOT FOUND OR lower(coalesce(p.status,''))<>'active' OR lower(coalesce(p.role,'')) IN ('','tecnico') THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT lower(btrim(c.name)) INTO cargo_name FROM public.cargos c WHERE c.id=p.cargo_id FOR SHARE;
 admin_role:=lower(p.role) IN ('admin','superadmin','super_admin');
 v_module_key:=CASE WHEN p_mode='replan' THEN 'mant_operaciones' ELSE 'mant_recursos' END;
 IF NOT admin_role AND NOT EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key=v_module_key AND rm.access_level='ED' FOR SHARE) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF p_mode='replan' THEN
   -- Same creator cargo and direct active person link as the weekly planner.
   IF cargo_name IS NULL OR NOT(cargo_name IN ('jefe departamento de mantenimiento','jefe de planificación','jefe de equipos móviles y estacionarios') OR cargo_name LIKE 'jefe de taller mina %' OR cargo_name LIKE 'jefe mina %' OR cargo_name LIKE 'jefe de mina %') THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
   SELECT array_agg(q.id) INTO ids FROM (SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.profile_id=a AND pe.employment_status='active' ORDER BY pe.id LIMIT 2 FOR SHARE) q;
   IF coalesce(cardinality(ids),0)<>1 THEN RAISE EXCEPTION 'CLOSE_IDENTITY_UNCONFIRMED' USING ERRCODE='42501'; END IF;
 ELSIF cargo_name LIKE 'jefe de taller mina %' THEN
   -- Global resource windows require organization-level resource authority, not site-local OT ED.
   RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501';
 END IF;
 RETURN a;
END;$auth$;

REVOKE ALL ON FUNCTION public.motil_planning_actor_preview_v1(uuid, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_planning_actor_preview_v1(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_planning_replan_preview_v1(p_org uuid,p_ot uuid,p_scheduled date,p_assigned uuid,p_expected jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $replan$
DECLARE a uuid; w public.maintenance_work_orders%ROWTYPE; previous jsonb; assignee public.people%ROWTYPE; assignee_name text; event_id bigint; stamp timestamp; cargo_name text; site text; title_key text; person_sites text[];
BEGIN
 a:=public.motil_planning_actor_preview_v1(p_org,'replan');
 IF p_ot IS NULL OR p_scheduled IS NULL OR p_expected IS NULL OR jsonb_typeof(p_expected)<>'object' THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('motil-planning:'||p_org::text,1202613));
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);
 IF coalesce(w.status,'') NOT IN ('open','assigned','pending','planned') OR w.timer_status IS DISTINCT FROM 'idle' OR w.timer_start_time IS NOT NULL OR coalesce(w.total_timer_seconds,0)>0 THEN
  RAISE EXCEPTION 'PLANNING_ORDER_NOT_REPLANNABLE' USING ERRCODE='55000';
 END IF;
 previous:=jsonb_build_object('scheduled_date',w.scheduled_date,'assigned_person_id',w.assigned_person_id,'status',w.status,'timer_status',w.timer_status,'updated_at',w.updated_at,'canonical_asset_id',w.canonical_asset_id);
 IF previous IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'PLANNING_PREIMAGE_CHANGED' USING ERRCODE='55000'; END IF;
 IF p_assigned IS NOT NULL THEN
   SELECT * INTO assignee FROM public.people WHERE organization_id=p_org AND id=p_assigned AND employment_status='active' AND profile_id IS NOT NULL FOR SHARE;
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=assignee.profile_id AND p.organization_id=p_org AND lower(coalesce(p.status,''))='active' FOR SHARE) THEN RAISE EXCEPTION 'PLANNING_ASSIGNEE_UNAVAILABLE' USING ERRCODE='55000'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(w.support_people) s WHERE s->>'person_id'=p_assigned::text) THEN RAISE EXCEPTION 'PLANNING_ASSIGNEE_SUPPORT_CONFLICT' USING ERRCODE='55000'; END IF;
   assignee_name:=assignee.full_name;
   SELECT lower(btrim(c.name)) INTO cargo_name FROM public.profiles p JOIN public.cargos c ON c.id=p.cargo_id WHERE p.id=a AND p.organization_id=p_org;
   site:=CASE cargo_name WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
   IF site IS NOT NULL THEN
     title_key:=lower(translate(coalesce(assignee.role_title,''),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN'));
     SELECT array_agg(s) INTO person_sites FROM (VALUES('Don Jaime','don\s+jaime'),('San Pedro','san\s+pedro'),('Peumo','peumo')) x(s,pattern) WHERE title_key~('(^|[^a-z])'||pattern||'([^a-z]|$)');
     IF coalesce(cardinality(person_sites),0)>1 OR (coalesce(cardinality(person_sites),0)=1 AND title_key~'(^|[^a-z])(mina|mecanico|taller)([^a-z]|$)' AND person_sites[1]<>site) THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
   END IF;
 END IF;
 IF p_assigned IS NOT NULL AND EXISTS(SELECT 1 FROM public.maintenance_work_orders q WHERE q.organization_id=p_org AND q.id<>p_ot AND q.scheduled_date=p_scheduled AND q.assigned_person_id=p_assigned AND lower(coalesce(q.status,'')) NOT IN ('completed','closed','cancelled','canceled')) THEN RAISE EXCEPTION 'PLANNING_PERSON_DOUBLE_BOOKED' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.maintenance_work_orders q WHERE q.organization_id=p_org AND q.id<>p_ot AND q.scheduled_date=p_scheduled AND lower(coalesce(q.status,'')) NOT IN ('completed','closed','cancelled','canceled') AND (
  (w.canonical_asset_id IS NOT NULL AND q.canonical_asset_id=w.canonical_asset_id) OR (w.asset_id IS NOT NULL AND q.asset_id=w.asset_id))) THEN RAISE EXCEPTION 'PLANNING_ASSET_DOUBLE_BOOKED' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.maintenance_resource_windows v WHERE v.organization_id=p_org AND v.availability='unavailable' AND p_scheduled BETWEEN v.start_date AND v.end_date AND ((v.resource_type='person' AND v.resource_id=p_assigned) OR (v.resource_type='asset' AND (v.resource_id=w.canonical_asset_id OR v.resource_id=w.asset_id)))) THEN RAISE EXCEPTION 'PLANNING_RESOURCE_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF w.scheduled_date IS NOT DISTINCT FROM p_scheduled AND w.assigned_person_id IS NOT DISTINCT FROM p_assigned THEN
   RETURN jsonb_build_object('workOrder',jsonb_build_object('id',w.id,'work_order_number',w.work_order_number,'scheduled_date',w.scheduled_date,'assigned_person_id',w.assigned_person_id,'assigned_to_name',w.assigned_to_name),'unchanged',true);
 END IF;
 stamp:=clock_timestamp() AT TIME ZONE 'UTC';
 UPDATE public.maintenance_work_orders SET scheduled_date=p_scheduled,assigned_person_id=p_assigned,assigned_to_name=assignee_name,updated_at=stamp
  WHERE organization_id=p_org AND id=p_ot RETURNING * INTO w;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'work_order_replanned',clock_timestamp(),a,'maintenance_work_orders',p_ot::text,'Programación de OT actualizada',jsonb_build_object('previous',previous,'scheduled_date',p_scheduled,'assigned_person_id',p_assigned,'updated_at',w.updated_at)) RETURNING id INTO event_id;
 RETURN jsonb_build_object('workOrder',jsonb_build_object('id',w.id,'work_order_number',w.work_order_number,'scheduled_date',w.scheduled_date,'assigned_person_id',w.assigned_person_id,'assigned_to_name',w.assigned_to_name),'event_id',event_id,'unchanged',false);
END;$replan$;

REVOKE ALL ON FUNCTION public.motil_planning_replan_preview_v1(uuid, uuid, date, uuid, jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_planning_replan_preview_v1(uuid, uuid, date, uuid, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_planning_window_preview_v1(p_org uuid,p_type text,p_resource uuid,p_from date,p_until date,p_availability text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $window$
DECLARE a uuid; v public.maintenance_resource_windows%ROWTYPE; conflicts int; existing boolean;
BEGIN
 a:=public.motil_planning_actor_preview_v1(p_org,'window');
 IF p_type IS NULL OR p_type NOT IN ('person','asset') OR p_resource IS NULL OR p_from IS NULL OR p_until IS NULL OR p_until<p_from OR p_availability IS NULL OR p_availability NOT IN ('available','unavailable') THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('motil-planning:'||p_org::text,1202613));
 IF p_type='person' THEN
   IF NOT EXISTS(SELECT 1 FROM public.people WHERE organization_id=p_org AND id=p_resource AND employment_status='active') THEN RAISE EXCEPTION 'PLANNING_RESOURCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 ELSE
   -- New windows use canonical IDs; historic OT asset_id windows are honored by replan.
   IF NOT EXISTS(SELECT 1 FROM canonical.assets WHERE organization_id=p_org AND id=p_resource) THEN RAISE EXCEPTION 'PLANNING_RESOURCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO v FROM public.maintenance_resource_windows WHERE organization_id=p_org AND resource_type=p_type AND resource_id=p_resource AND start_date=p_from AND end_date=p_until AND availability=p_availability AND reason IS NOT DISTINCT FROM nullif(btrim(p_reason),'') ORDER BY id LIMIT 1;
 existing:=FOUND;
 IF NOT existing THEN
   INSERT INTO public.maintenance_resource_windows(organization_id,resource_type,resource_id,start_date,end_date,availability,reason,created_by)
   VALUES(p_org,p_type,p_resource,p_from,p_until,p_availability,nullif(btrim(p_reason),''),a) RETURNING * INTO v;
 END IF;
 -- Real unavailability must be recorded even if prior OTs conflict. It does
 -- NOT approve replanning, cancel an existing order or override unavailability.
 SELECT count(*) INTO conflicts FROM public.maintenance_work_orders q WHERE q.organization_id=p_org AND lower(coalesce(q.status,'')) NOT IN ('completed','closed','cancelled','canceled') AND q.scheduled_date BETWEEN p_from AND p_until AND p_availability='unavailable' AND ((p_type='person' AND q.assigned_person_id=p_resource) OR (p_type='asset' AND (q.canonical_asset_id=p_resource OR q.asset_id=p_resource)));
 RETURN jsonb_build_object('window',jsonb_build_object('id',v.id,'resource_type',v.resource_type,'resource_id',v.resource_id,'start_date',v.start_date,'end_date',v.end_date,'availability',v.availability,'reason',v.reason),'alreadyRecorded',existing,'conflictCount',conflicts);
END;$window$;

REVOKE ALL ON FUNCTION public.motil_planning_window_preview_v1(uuid, text, uuid, date, date, text, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_planning_window_preview_v1(uuid, text, uuid, date, date, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_preventive_creator_preview_v1(p_org uuid,p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $f$
DECLARE p public.profiles%ROWTYPE; c text; ids uuid[];
BEGIN
 IF p_actor IS NULL OR public.current_application_user_id() IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT lower(btrim(name)) INTO c FROM public.cargos WHERE id=p.cargo_id FOR SHARE;
 IF c IS NULL OR NOT(c IN('jefe departamento de mantenimiento','jefe de planificación','jefe de equipos móviles y estacionarios') OR c LIKE 'jefe de taller mina %' OR c LIKE 'jefe mina %' OR c LIKE 'jefe de mina %') THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT(coalesce(p.role IN('admin','superadmin','super_admin'),false) OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT array_agg(q.id) INTO ids FROM (SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.profile_id=p_actor AND pe.employment_status='active' ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 IF cardinality(ids) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 RETURN c;
END;$f$;

REVOKE ALL ON FUNCTION public.motil_preventive_creator_preview_v1(uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_preventive_creator_preview_v1(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_preventive_generation_preview_ready_v1() RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $f$ SELECT true; $f$;

REVOKE ALL ON FUNCTION public.motil_preventive_generation_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_preventive_generation_preview_ready_v1() TO service_role;

CREATE OR REPLACE FUNCTION public.motil_generate_preventive_preview_v1(p_org uuid,p_schedule uuid,p_actor uuid,p_assignee uuid,p_hourly boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $f$
DECLARE first_pointer uuid; s public.preventive_maintenance_schedules%ROWTYPE; w public.maintenance_work_orders%ROWTYPE;
 cargo text; creator uuid; creator_ids uuid[]; person public.people%ROWTYPE; actor_person uuid;
 v_asset_id uuid; loc text; asset_site text; head_site text; person_sites text[]; role_title_norm text;
 app public.maintenance_standard_job_plan_applications%ROWTYPE; plan public.maintenance_standard_job_plans%ROWTYPE;
 outid uuid; due_status text; existing boolean:=false; plan_result jsonb; requirements integer:=0;
 assignee_changed boolean:=false; ts timestamptz; date_to_generate date; prior_active boolean:=false;
BEGIN
 IF public.motil_preventive_generation_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF p_hourly IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 cargo:=public.motil_preventive_creator_preview_v1(p_org,p_actor);
 IF p_hourly AND NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_actor AND organization_id=p_org) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT p_hourly AND p_assignee IS NULL THEN RAISE EXCEPTION 'PREVENTIVE_ASSIGNEE_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT generated_work_order_id INTO first_pointer FROM public.preventive_maintenance_schedules WHERE id=p_schedule AND organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 -- Close advances the hour schedule with OT→schedule locks. Never lock the schedule first when an OT exists.
 IF first_pointer IS NOT NULL THEN
   SELECT * INTO w FROM public.maintenance_work_orders WHERE id=first_pointer AND organization_id=p_org FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_LINK_INVALID' USING ERRCODE='55000'; END IF;
 END IF;
 SELECT * INTO s FROM public.preventive_maintenance_schedules WHERE id=p_schedule AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR s.generated_work_order_id IS DISTINCT FROM first_pointer THEN RAISE EXCEPTION 'PREVENTIVE_POINTER_CHANGED' USING ERRCODE='55000'; END IF;
 IF s.enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'PREVENTIVE_DISABLED' USING ERRCODE='55000'; END IF;
 IF s.canonical_asset_id IS NOT NULL AND s.asset_id IS DISTINCT FROM s.canonical_asset_id THEN RAISE EXCEPTION 'PREVENTIVE_ASSET_INVALID' USING ERRCODE='55000'; END IF;
 v_asset_id:=coalesce(s.canonical_asset_id,s.asset_id);
 SELECT lower(btrim(coalesce(location,''))) INTO loc FROM canonical.assets WHERE id=v_asset_id AND organization_id=p_org FOR SHARE;
 IF NOT FOUND OR v_asset_id IS NULL THEN RAISE EXCEPTION 'PREVENTIVE_ASSET_INVALID' USING ERRCODE='55000'; END IF;
 asset_site:=CASE WHEN loc~'^(mina[[:space:]]+)?don jaime$' THEN 'Don Jaime' WHEN loc~'^(mina[[:space:]]+)?san pedro$' THEN 'San Pedro' WHEN loc~'^(mina[[:space:]]+)?peumo$' THEN 'Peumo' END;
 head_site:=CASE cargo WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
 SELECT id INTO actor_person FROM public.people WHERE organization_id=p_org AND profile_id=p_actor AND employment_status='active';
 IF head_site IS NOT NULL AND asset_site IS NOT NULL AND asset_site<>head_site THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
 IF p_assignee IS NOT NULL THEN
  SELECT * INTO person FROM public.people WHERE id=p_assignee AND organization_id=p_org AND employment_status='active' AND profile_id IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_ASSIGNEE_REQUIRED' USING ERRCODE='22023'; END IF;
  role_title_norm:=translate(lower(coalesce(person.role_title,'')),'áéíóúü','aeiouu');
  IF head_site IS NOT NULL AND role_title_norm~'(^|[^[:alnum:]_])(mina|mecanico|taller)($|[^[:alnum:]_])' THEN
    person_sites:=array_remove(ARRAY[CASE WHEN role_title_norm~'(^|[^[:alnum:]_])don[[:space:]]+jaime($|[^[:alnum:]_])' THEN 'Don Jaime' END,CASE WHEN role_title_norm~'(^|[^[:alnum:]_])san[[:space:]]+pedro($|[^[:alnum:]_])' THEN 'San Pedro' END,CASE WHEN role_title_norm~'(^|[^[:alnum:]_])peumo($|[^[:alnum:]_])' THEN 'Peumo' END],NULL);
    IF cardinality(person_sites)>1 OR (cardinality(person_sites)=1 AND person_sites[1]<>head_site) THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
  END IF;
 END IF;
 IF first_pointer IS NOT NULL THEN
  IF w.created_by IS NULL OR w.canonical_asset_id IS DISTINCT FROM v_asset_id OR lower(coalesce(w.work_type,''))<>'preventive' THEN RAISE EXCEPTION 'PREVENTIVE_LINK_INVALID' USING ERRCODE='55000'; END IF;
  IF lower(coalesce(w.status,'')) IN ('open','assigned','pending','planned','in_progress','paused') THEN
   existing:=true;outid:=w.id;
   PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,w.id,p_actor);
   IF p_assignee IS NOT NULL AND w.assigned_person_id IS NOT NULL AND w.assigned_person_id<>p_assignee THEN RAISE EXCEPTION 'PREVENTIVE_ASSIGNEE_CHANGED' USING ERRCODE='55000'; END IF;
  ELSIF lower(coalesce(w.status,'')) IN ('completed','closed','cancelled','canceled') THEN
   IF p_hourly OR coalesce(s.frequency_hours,0)>0 OR s.next_scheduled_date IS NULL OR w.scheduled_date IS NULL OR s.next_scheduled_date<=w.scheduled_date THEN RAISE EXCEPTION 'PREVENTIVE_CYCLE_UNCHANGED' USING ERRCODE='55000'; END IF;
  ELSE RAISE EXCEPTION 'PREVENTIVE_LINK_INVALID' USING ERRCODE='55000'; END IF;
 END IF;
 IF NOT existing THEN
   IF p_hourly THEN
    SELECT hour_status INTO due_status FROM public.preventive_maintenance_hour_status_v1 WHERE organization_id=p_org AND schedule_id=p_schedule;
    IF NOT FOUND OR due_status IS DISTINCT FROM 'overdue' OR coalesce(s.frequency_hours,0)<=0 THEN RAISE EXCEPTION 'PREVENTIVE_NOT_DUE' USING ERRCODE='55000'; END IF;
    date_to_generate:=coalesce(s.next_scheduled_date,current_date);
   ELSE
    IF s.next_scheduled_date IS NULL THEN RAISE EXCEPTION 'PREVENTIVE_DATE_REQUIRED' USING ERRCODE='55000'; END IF;
    date_to_generate:=s.next_scheduled_date;
   END IF;
   -- Operational creator is an auth.users FK. No guessed email or null fallback.
   SELECT array_agg(u.id) INTO creator_ids FROM auth.users u WHERE u.id=p_actor OR u.id IN(SELECT l.auth_user_id FROM public.auth_profile_identity_links l WHERE l.profile_id=p_actor);
   IF cardinality(creator_ids) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'PREVENTIVE_CREATOR_UNVERIFIED' USING ERRCODE='42501'; END IF;
   creator:=creator_ids[1];
   IF head_site IS NOT NULL AND asset_site IS NULL AND p_assignee IS DISTINCT FROM actor_person THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO app FROM public.maintenance_standard_job_plan_applications WHERE organization_id=p_org AND preventive_schedule_id=p_schedule AND status='active' FOR UPDATE;
 IF FOUND THEN
  SELECT * INTO plan FROM public.maintenance_standard_job_plans WHERE id=app.plan_id AND organization_id=p_org FOR UPDATE;
  IF NOT FOUND OR plan.status IS DISTINCT FROM 'approved' OR (plan.canonical_asset_id IS NOT NULL AND plan.canonical_asset_id<>v_asset_id) THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_APPROVED' USING ERRCODE='55000'; END IF;
  IF public.motil_standard_plan_apply_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 END IF;
 ts:=clock_timestamp();
 IF NOT existing THEN
  INSERT INTO public.maintenance_work_orders(organization_id,work_order_number,canonical_asset_id,title,description,work_type,status,priority,scheduled_date,planned_duration_hours,created_by,created_at,updated_at,assigned_person_id,assigned_to_name,workshop_site)
  VALUES(p_org,'OT-'||to_char(ts,'YYYYMMDDHH24MISSMS')||'-'||substr(gen_random_uuid()::text,1,8),v_asset_id,s.task_name,s.description,'preventive','planned',coalesce(s.priority,'medium'),date_to_generate,s.estimated_duration_hours,creator,ts AT TIME ZONE 'UTC',ts AT TIME ZONE 'UTC',p_assignee,person.full_name,asset_site)
  RETURNING id INTO outid;
  assignee_changed:=p_assignee IS NOT NULL;
  UPDATE public.preventive_maintenance_schedules SET canonical_asset_id=v_asset_id,generated_work_order_id=outid,last_generated_at=ts,updated_at=ts AT TIME ZONE 'UTC' WHERE id=p_schedule AND organization_id=p_org;
  INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
  VALUES(p_org,outid,v_asset_id,'created_from_schedule',p_actor,'preventive_maintenance_schedules',p_schedule::text,'OT generada desde plan preventivo',jsonb_build_object('schedule_id',p_schedule,'standard_plan_id',plan.id));
 ELSIF p_assignee IS NOT NULL AND w.assigned_person_id IS NULL THEN
  IF lower(coalesce(w.status,'')) NOT IN ('open','assigned','pending','planned') OR w.start_date IS NOT NULL OR coalesce(w.timer_status,'idle')<>'idle' OR greatest(coalesce(w.total_timer_seconds,0),coalesce(w.total_timer_minutes,0)*60)>0 OR coalesce(w.actual_duration_hours,0)>0 THEN RAISE EXCEPTION 'PREVENTIVE_ASSIGNEE_CHANGED' USING ERRCODE='55000'; END IF;
  UPDATE public.maintenance_work_orders SET assigned_person_id=p_assignee,assigned_to_name=person.full_name,updated_at=ts AT TIME ZONE 'UTC' WHERE id=outid AND organization_id=p_org;
  assignee_changed:=true;
 END IF;
 IF plan.id IS NOT NULL THEN
   plan_result:=public.motil_apply_standard_plan_preview_v1(p_org,outid,plan.id,p_actor);
   requirements:=(plan_result->>'createdRequirements')::integer;
   IF requirements IS NULL OR requirements<0 THEN RAISE EXCEPTION 'STANDARD_PLAN_RESULT_UNKNOWN' USING ERRCODE='55000'; END IF;
 END IF;
 IF p_assignee IS NOT NULL AND (assignee_changed OR NOT EXISTS(SELECT 1 FROM public.work_order_events WHERE organization_id=p_org AND work_order_id=outid AND event_type='schedule_executor_assigned')) THEN
  INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
  VALUES(p_org,outid,v_asset_id,'schedule_executor_assigned',p_actor,'preventive_maintenance_schedules',p_schedule::text,'Responsable asignado al generar OT desde plan preventivo',jsonb_build_object('assigned_person_id',p_assignee,'assigned_person_name',person.full_name));
 END IF;
 RETURN jsonb_build_object('workOrderId',outid,'existing',existing,'assignedPersonId',coalesce(p_assignee,w.assigned_person_id),'assignedPersonName',coalesce(person.full_name,w.assigned_to_name),'planApplied',plan.id IS NOT NULL,'standardPlanApplied',plan.id IS NOT NULL,'standardPlan',CASE WHEN plan.id IS NOT NULL THEN jsonb_build_object('id',plan.id,'planCode',plan.plan_code,'name',plan.name) END,'createdRequirements',requirements);
END;$f$;

REVOKE ALL ON FUNCTION public.motil_generate_preventive_preview_v1(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_generate_preventive_preview_v1(uuid, uuid, uuid, uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_preventive_plan_actor_preview_v1(p_org uuid,p_actor uuid,p_schedule uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $f$
DECLARE p public.profiles%ROWTYPE; s public.preventive_maintenance_schedules%ROWTYPE; c text; v_asset uuid; loc text; site text; actor_site text; people_count integer;
BEGIN
 IF p_actor IS NULL OR public.current_application_user_id() IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND status='active' FOR SHARE;
 IF NOT FOUND OR NOT(coalesce(p.role IN('admin','superadmin','super_admin'),false) OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.preventive_maintenance_schedules WHERE id=p_schedule AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF s.canonical_asset_id IS NOT NULL AND s.asset_id IS DISTINCT FROM s.canonical_asset_id THEN RAISE EXCEPTION 'PREVENTIVE_ASSET_INVALID' USING ERRCODE='55000'; END IF;
 v_asset:=coalesce(s.canonical_asset_id,s.asset_id);
 SELECT lower(btrim(coalesce(location,''))) INTO loc FROM canonical.assets WHERE id=v_asset AND organization_id=p_org FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVENTIVE_ASSET_INVALID' USING ERRCODE='55000'; END IF;
 SELECT lower(btrim(name)) INTO c FROM public.cargos WHERE id=p.cargo_id FOR SHARE;
 actor_site:=CASE c WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
 site:=CASE WHEN loc~'^(mina[[:space:]]+)?don jaime$' THEN 'Don Jaime' WHEN loc~'^(mina[[:space:]]+)?san pedro$' THEN 'San Pedro' WHEN loc~'^(mina[[:space:]]+)?peumo$' THEN 'Peumo' END;
 IF actor_site IS NOT NULL THEN
  SELECT count(*) INTO people_count FROM (SELECT id FROM public.people WHERE organization_id=p_org AND profile_id=p_actor AND employment_status='active' LIMIT 2 FOR SHARE) x;
  IF people_count<>1 OR site IS DISTINCT FROM actor_site THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN v_asset;
END;$f$;

REVOKE ALL ON FUNCTION public.motil_preventive_plan_actor_preview_v1(uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_preventive_plan_actor_preview_v1(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_apply_standard_plan_schedule_preview_v1(p_org uuid,p_schedule uuid,p_plan uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $f$
DECLARE v_asset uuid; pl public.maintenance_standard_job_plans%ROWTYPE; ap public.maintenance_standard_job_plan_applications%ROWTYPE;
BEGIN
 IF public.motil_preventive_generation_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 v_asset:=public.motil_preventive_plan_actor_preview_v1(p_org,p_actor,p_schedule);
 SELECT * INTO pl FROM public.maintenance_standard_job_plans WHERE id=p_plan AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR pl.status IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_APPROVED' USING ERRCODE='55000'; END IF;
 IF pl.canonical_asset_id IS NOT NULL AND pl.canonical_asset_id<>v_asset THEN RAISE EXCEPTION 'STANDARD_PLAN_ASSET_MISMATCH' USING ERRCODE='55000'; END IF;
 SELECT * INTO ap FROM public.maintenance_standard_job_plan_applications WHERE organization_id=p_org AND preventive_schedule_id=p_schedule AND status='active' FOR UPDATE;
 IF FOUND THEN
  IF ap.plan_id<>p_plan THEN RAISE EXCEPTION 'STANDARD_PLAN_ALREADY_ACTIVE' USING ERRCODE='55000'; END IF;
  RETURN jsonb_build_object('ok',true);
 END IF;
 INSERT INTO public.maintenance_standard_job_plan_applications(organization_id,plan_id,preventive_schedule_id,status,applied_by,applied_at)
 VALUES(p_org,p_plan,p_schedule,'active',p_actor,clock_timestamp());
 RETURN jsonb_build_object('ok',true);
END;$f$;

REVOKE ALL ON FUNCTION public.motil_apply_standard_plan_schedule_preview_v1(uuid, uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_apply_standard_plan_schedule_preview_v1(uuid, uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_propose_schedule_plan_preview_v1(p_org uuid,p_schedule uuid,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $f$
DECLARE v_asset uuid; s public.preventive_maintenance_schedules%ROWTYPE; found_plans uuid[]; v_plan uuid; pl public.maintenance_standard_job_plans%ROWTYPE;
BEGIN
 IF public.motil_preventive_generation_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 v_asset:=public.motil_preventive_plan_actor_preview_v1(p_org,p_actor,p_schedule);
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_actor AND organization_id=p_org) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT s FROM public.preventive_maintenance_schedules WHERE id=p_schedule AND organization_id=p_org FOR UPDATE;
 SELECT array_agg(q.id) INTO found_plans FROM (SELECT DISTINCT p.id FROM public.maintenance_standard_job_plan_applications a JOIN public.maintenance_standard_job_plans p ON p.id=a.plan_id AND p.organization_id=a.organization_id WHERE a.organization_id=p_org AND a.preventive_schedule_id=p_schedule AND p.status IN ('proposed','approved') ORDER BY p.id LIMIT 2) q;
 IF coalesce(cardinality(found_plans),0)>1 THEN RAISE EXCEPTION 'STANDARD_PLAN_ALREADY_ACTIVE' USING ERRCODE='55000'; END IF;
 IF cardinality(found_plans)=1 THEN
  SELECT * INTO STRICT pl FROM public.maintenance_standard_job_plans WHERE id=found_plans[1] AND organization_id=p_org FOR UPDATE;
  IF pl.status NOT IN ('proposed','approved') OR (pl.canonical_asset_id IS NOT NULL AND pl.canonical_asset_id<>v_asset) THEN RAISE EXCEPTION 'STANDARD_PLAN_ASSET_MISMATCH' USING ERRCODE='55000'; END IF;
  RETURN pl.id;
 END IF;
 INSERT INTO public.maintenance_standard_job_plans(organization_id,plan_code,name,work_type,canonical_asset_id,status,estimated_duration_hours,reason,evidence_reference,proposed_by,proposed_at,created_at,updated_at)
 VALUES(p_org,'SJP-'||upper(substr(replace(p_schedule::text,'-',''),1,10)),s.task_name,'preventive',v_asset,'proposed',s.estimated_duration_hours,'Propuesto desde pauta preventiva existente',s.source_reference,p_actor,now(),now(),now()) RETURNING id INTO v_plan;
 INSERT INTO public.maintenance_standard_job_plan_applications(organization_id,plan_id,preventive_schedule_id,status,applied_by,applied_at,created_at)
 VALUES(p_org,v_plan,p_schedule,'inactive',p_actor,now(),now());
 RETURN v_plan;
END;$f$;

REVOKE ALL ON FUNCTION public.motil_propose_schedule_plan_preview_v1(uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_propose_schedule_plan_preview_v1(uuid, uuid, uuid) TO service_role;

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

REVOKE ALL ON FUNCTION public.motil_create_preventive_schedule_preview_v2(uuid,uuid,uuid,text,text,integer,numeric,date,numeric,text),public.motil_set_preventive_schedule_enabled_preview_v2(uuid,uuid,uuid,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_create_preventive_schedule_preview_v2(uuid,uuid,uuid,text,text,integer,numeric,date,numeric,text),public.motil_set_preventive_schedule_enabled_preview_v2(uuid,uuid,uuid,boolean,boolean) TO service_role;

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
