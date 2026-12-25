-- MB-13 REVIEW ONLY: maintenance planning mutations. Not a migration.
-- Unconverted planning/stock/OT writers remain. Do not enable on a hosted branch.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_planning_preview_ready_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;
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
-- Both candidate planning mutators take the same org lock before any OT lock.
-- No claim about legacy/external mutations unless and until they adopt it.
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
REVOKE ALL ON FUNCTION public.motil_planning_preview_ready_v1(),public.motil_planning_actor_preview_v1(uuid,text),public.motil_planning_replan_preview_v1(uuid,uuid,date,uuid,jsonb),public.motil_planning_window_preview_v1(uuid,text,uuid,date,date,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_planning_preview_ready_v1(),public.motil_planning_actor_preview_v1(uuid,text),public.motil_planning_replan_preview_v1(uuid,uuid,date,uuid,jsonb),public.motil_planning_window_preview_v1(uuid,text,uuid,date,date,text,text) TO service_role;
COMMIT;

