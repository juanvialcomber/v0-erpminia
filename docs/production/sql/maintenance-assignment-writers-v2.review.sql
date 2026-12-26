-- MB14 REVIEW ONLY. Isolated qualification only; no active migration.
-- Existing application lifecycle and planning helpers must be installed first.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_assignment_preview_ready_v2() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;

-- Internal canonical person validation. Callers separately establish actor and
-- parent scope. No service EXECUTE grant is exposed on private helpers.
CREATE OR REPLACE FUNCTION public.motil_assignment_person_name_v2(p_org uuid,p_person uuid,p_site text,p_allow_null boolean) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE pe public.people%ROWTYPE; title_key text; sites text[];
BEGIN
 IF p_person IS NULL THEN
  IF p_allow_null THEN RETURN NULL; END IF;
  RAISE EXCEPTION 'ASSIGNMENT_PERSON_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT * INTO pe FROM public.people WHERE id=p_person AND organization_id=p_org AND employment_status='active' AND profile_id IS NOT NULL FOR SHARE;
 IF NOT FOUND OR nullif(btrim(pe.full_name),'') IS NULL THEN RAISE EXCEPTION 'ASSIGNMENT_PERSON_INVALID' USING ERRCODE='55000'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=pe.profile_id AND organization_id=p_org AND lower(coalesce(status,''))='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSIGNMENT_PERSON_INVALID' USING ERRCODE='55000'; END IF;
 IF p_site IS NOT NULL THEN
  title_key:=lower(translate(coalesce(pe.role_title,''),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN'));
  SELECT array_agg(s) INTO sites FROM (VALUES('Don Jaime','don\s+jaime'),('San Pedro','san\s+pedro'),('Peumo','peumo')) x(s,pattern) WHERE title_key~('(^|[^a-z])'||pattern||'([^a-z]|$)');
  IF coalesce(cardinality(sites),0)>1 OR (coalesce(cardinality(sites),0)=1 AND title_key~'(^|[^a-z])(mina|mecanico|taller)([^a-z]|$)' AND sites[1]<>p_site)
   THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN pe.full_name;
END;$fn$;

CREATE OR REPLACE FUNCTION public.motil_lock_assignment_parent_v2(p_org uuid,p_ot uuid) RETURNS public.maintenance_work_orders
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE w public.maintenance_work_orders%ROWTYPE;
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE id=p_ot AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF lower(coalesce(w.status,'')) NOT IN ('open','assigned','pending','planned') OR w.timer_status IS DISTINCT FROM 'idle'
   OR w.timer_start_time IS NOT NULL OR greatest(coalesce(w.total_timer_seconds,0),coalesce(w.total_timer_minutes,0)*60)>0
   OR w.start_date IS NOT NULL OR w.closed_at IS NOT NULL
   OR EXISTS(SELECT 1 FROM public.work_order_closure_cost_snapshots WHERE organization_id=p_org AND work_order_id=p_ot)
 THEN RAISE EXCEPTION 'ASSIGNMENT_ORDER_FROZEN' USING ERRCODE='55000'; END IF;
 RETURN w;
END;$fn$;

CREATE OR REPLACE FUNCTION public.motil_validate_assignment_target_v2(p_org uuid,p_ot uuid,p_person uuid,p_actor uuid,p_allow_null boolean) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; cargo text; site text;
BEGIN
 IF public.motil_assignment_preview_ready_v2() IS DISTINCT FROM true THEN RAISE EXCEPTION 'ASSIGNMENT_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 w:=public.motil_lock_assignment_parent_v2(p_org,p_ot);
 IF p_actor IS NULL OR public.current_application_user_id() IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND lower(coalesce(status,''))='active' FOR SHARE;
 IF NOT FOUND OR lower(coalesce(p.role,'')) IN ('','tecnico') THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF lower(p.role) NOT IN ('admin','superadmin','super_admin') THEN
  PERFORM 1 FROM public.role_matrix WHERE cargo_id=p.cargo_id AND module_key='mant_operaciones' AND access_level='ED' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,p_actor);
 IF p.cargo_id IS NOT NULL THEN SELECT lower(btrim(name)) INTO cargo FROM public.cargos WHERE id=p.cargo_id FOR SHARE; END IF;
 site:=CASE cargo WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
 IF jsonb_typeof(w.support_people) IS DISTINCT FROM 'array' OR (p_person IS NOT NULL AND w.support_people @> jsonb_build_array(jsonb_build_object('person_id',p_person::text)))
 THEN RAISE EXCEPTION 'ASSIGNMENT_SUPPORT_CONFLICT' USING ERRCODE='55000'; END IF;
 RETURN public.motil_assignment_person_name_v2(p_org,p_person,site,p_allow_null);
END;$fn$;

CREATE OR REPLACE FUNCTION public.motil_apply_assignment_v2(p_org uuid,p_ot uuid,p_person uuid,p_expected jsonb,p_allow_null boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE a uuid:=public.current_application_user_id(); w public.maintenance_work_orders%ROWTYPE; prior uuid; label text; v_now timestamptz; actor_name text;
BEGIN
 w:=public.motil_lock_assignment_parent_v2(p_org,p_ot);
 label:=public.motil_validate_assignment_target_v2(p_org,p_ot,p_person,a,p_allow_null);
 IF p_expected IS NOT NULL AND (jsonb_typeof(p_expected) IS DISTINCT FROM 'object'
 OR p_expected IS DISTINCT FROM jsonb_build_object('status',w.status,'updated_at',w.updated_at,'assigned_person_id',w.assigned_person_id,
  'timer_status',w.timer_status,'support_people',w.support_people,'workshop_site',w.workshop_site))
 THEN RAISE EXCEPTION 'ASSIGNMENT_PREIMAGE_CHANGED' USING ERRCODE='55000'; END IF;
 IF w.assigned_person_id IS NOT DISTINCT FROM p_person AND w.assigned_to_name IS NOT DISTINCT FROM label THEN
  RETURN jsonb_build_object('data',to_jsonb(w),'unchanged',true);
 END IF;
 prior:=w.assigned_person_id;v_now:=clock_timestamp();
 UPDATE public.maintenance_work_orders SET assigned_person_id=p_person,assigned_to_name=label,updated_at=v_now AT TIME ZONE 'UTC'
 WHERE id=p_ot AND organization_id=p_org RETURNING * INTO w;
 SELECT full_name INTO actor_name FROM public.profiles WHERE id=a AND organization_id=p_org;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,CASE WHEN p_person IS NULL THEN 'person_unassigned' ELSE 'person_assigned' END,v_now,a,actor_name,'people',coalesce(p_person::text,prior::text,p_ot::text),
 CASE WHEN p_person IS NULL THEN 'Responsable retirado de la OT' ELSE 'Persona asignada a la OT' END,
 jsonb_build_object('person_id',p_person,'person_name',label,'previous_person_id',prior));
 RETURN jsonb_build_object('data',to_jsonb(w),'unchanged',false);
END;$fn$;

CREATE OR REPLACE FUNCTION public.motil_assign_work_order_person_preview_v2(p_org uuid,p_ot uuid,p_person uuid,p_expected jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $fn$
BEGIN
 IF p_expected IS NULL THEN RAISE EXCEPTION 'ASSIGNMENT_PREIMAGE_CHANGED' USING ERRCODE='22023'; END IF;
 RETURN public.motil_apply_assignment_v2(p_org,p_ot,p_person,p_expected,true);
END;$fn$;

-- Preserve exact existing signature and void return. NULL audit argument
-- resolves to verified request actor; a supplied mismatched actor is rejected.
CREATE OR REPLACE FUNCTION public.assign_work_order_person(p_work_order_id uuid,p_person_id uuid,p_actor_id uuid DEFAULT NULL::uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $fn$
DECLARE a uuid:=public.current_application_user_id(); org uuid;
BEGIN
 IF a IS NULL OR (p_actor_id IS NOT NULL AND p_actor_id IS DISTINCT FROM a AND NOT EXISTS(
  SELECT 1 FROM public.auth_profile_identity_links WHERE profile_id=a AND auth_user_id=p_actor_id))
 THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO org FROM public.maintenance_work_orders WHERE id=p_work_order_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.motil_apply_assignment_v2(org,p_work_order_id,p_person_id,NULL,false);
END;$fn$;

-- Review creation + initial assignment is ONE transaction. If the review
-- already points at an OT, lock that parent first and revalidate linkage.
-- Replay matching assignment returns existing row only; never rewrites it.
CREATE OR REPLACE FUNCTION public.motil_create_review_work_order_assigned_preview_v2(
 p_org uuid,p_review uuid,p_asset uuid,p_person uuid,p_auth_creator uuid,p_title text,p_work_type text,
 p_priority text,p_scheduled date,p_description text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,canonical,auth,pg_temp AS $fn$
DECLARE a uuid:=public.current_application_user_id(); review public.operational_maintenance_reviews%ROWTYPE; w public.maintenance_work_orders%ROWTYPE;
 observed_ot uuid; p public.profiles%ROWTYPE; ids uuid[]; cargo text; site text; loc text; asset_site text; ed boolean; creator boolean; can_self boolean; emergency boolean; label text; r record; v_now timestamptz; replay boolean;
BEGIN
 IF public.motil_assignment_preview_ready_v2() IS DISTINCT FROM true THEN RAISE EXCEPTION 'ASSIGNMENT_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF p_person IS NULL OR p_auth_creator IS NULL OR a IS NULL OR p_asset IS NULL OR nullif(btrim(p_title),'') IS NULL
 THEN RAISE EXCEPTION 'ASSIGNMENT_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT linked_work_order_id INTO observed_ot FROM public.operational_maintenance_reviews WHERE id=p_review AND organization_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_INVALID' USING ERRCODE='42501'; END IF;
 IF observed_ot IS NOT NULL THEN
  SELECT * INTO w FROM public.maintenance_work_orders WHERE id=observed_ot AND organization_id=p_org FOR UPDATE;
  IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO review FROM public.operational_maintenance_reviews WHERE id=p_review AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR review.linked_work_order_id IS DISTINCT FROM observed_ot THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_CHANGED' USING ERRCODE='55000'; END IF;
 IF review.canonical_asset_id IS DISTINCT FROM p_asset THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_INVALID' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=a AND organization_id=p_org AND lower(coalesce(status,''))='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_auth_creator) OR (p_auth_creator IS DISTINCT FROM a AND NOT EXISTS(
  SELECT 1 FROM public.auth_profile_identity_links WHERE profile_id=a AND auth_user_id=p_auth_creator))
 THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT array_agg(q.id) INTO ids FROM(SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.profile_id=a AND pe.employment_status='active' ORDER BY pe.id LIMIT 2 FOR SHARE)q;
 IF coalesce(cardinality(ids),0)<>1 THEN RAISE EXCEPTION 'CLOSE_IDENTITY_UNCONFIRMED' USING ERRCODE='42501'; END IF;
 SELECT lower(btrim(name)) INTO cargo FROM public.cargos WHERE id=p.cargo_id FOR SHARE;
 ed:=lower(coalesce(p.role,'')) IN ('admin','superadmin','super_admin') OR EXISTS(SELECT 1 FROM public.role_matrix WHERE cargo_id=p.cargo_id AND module_key='mant_operaciones' AND access_level='ED' FOR SHARE);
 creator:=coalesce(cargo IN ('jefe departamento de mantenimiento','jefe de planificación','jefe de equipos móviles y estacionarios') OR cargo LIKE 'jefe de taller mina %' OR cargo LIKE 'jefe mina %' OR cargo LIKE 'jefe de mina %',false) AND ed;
 can_self:=coalesce(cargo LIKE 'mecánico%',false);
 emergency:=lower(coalesce(p_work_type,''))='emergency';
 IF emergency THEN
  IF NOT (creator OR coalesce(cargo LIKE 'mecánico%' OR cargo IN ('soldador','encargado de camionetas y camiones') OR cargo IN ('jefe departamento de mantenimiento','jefe de planificación','jefe de equipos móviles y estacionarios') OR cargo LIKE 'jefe de taller mina %' OR cargo LIKE 'jefe mina %' OR cargo LIKE 'jefe de mina %',false)) OR (NOT creator AND p_person IS DISTINCT FROM ids[1])
   THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 ELSE
  IF NOT (creator OR can_self) OR (NOT creator AND p_person IS DISTINCT FROM ids[1]) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 site:=CASE cargo WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
 SELECT lower(btrim(location)) INTO loc FROM public.canonical_assets_current WHERE id=p_asset AND organization_id=p_org AND is_active=true;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_INVALID' USING ERRCODE='42501'; END IF;
 asset_site:=CASE WHEN loc~'^(mina\s+)?don jaime$' THEN 'Don Jaime' WHEN loc~'^(mina\s+)?san pedro$' THEN 'San Pedro' WHEN loc~'^(mina\s+)?peumo$' THEN 'Peumo' END;
 IF site IS NOT NULL AND asset_site IS NOT NULL AND site<>asset_site THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
 label:=public.motil_assignment_person_name_v2(p_org,p_person,site,false);
 replay:=observed_ot IS NOT NULL;
 IF replay THEN
  IF w.canonical_asset_id IS DISTINCT FROM p_asset THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_INVALID' USING ERRCODE='42501'; END IF;
  IF w.assigned_person_id IS NOT NULL THEN
   PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,w.id,a);
   IF w.assigned_person_id IS DISTINCT FROM p_person THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_ALREADY_ASSIGNED' USING ERRCODE='55000'; END IF;
   RETURN jsonb_build_object('data',to_jsonb(w),'reviewStatus',review.status,'idempotentReplay',true);
  END IF;
  -- Recovery only for an unassigned, not-started order created by the same verified account.
  IF w.created_by IS DISTINCT FROM p_auth_creator THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
  IF w.workshop_site IS NOT NULL AND site IS NOT NULL AND w.workshop_site<>site THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
  w:=public.motil_lock_assignment_parent_v2(p_org,w.id);
 ELSE
  SELECT * INTO r FROM public.create_work_order_from_operational_review(p_org,p_review,p_auth_creator,p_title,p_work_type,p_priority,p_scheduled,p_description);
  IF r.work_order_id IS NULL THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_INVALID' USING ERRCODE='55000'; END IF;
  w:=public.motil_lock_assignment_parent_v2(p_org,r.work_order_id);
  IF w.assigned_person_id IS NOT NULL OR w.canonical_asset_id IS DISTINCT FROM p_asset THEN RAISE EXCEPTION 'ASSIGNMENT_REVIEW_CHANGED' USING ERRCODE='55000'; END IF;
  SELECT * INTO STRICT review FROM public.operational_maintenance_reviews WHERE id=p_review AND organization_id=p_org;
 END IF;
 IF jsonb_typeof(w.support_people) IS DISTINCT FROM 'array' OR w.support_people @> jsonb_build_array(jsonb_build_object('person_id',p_person::text)) THEN RAISE EXCEPTION 'ASSIGNMENT_SUPPORT_CONFLICT' USING ERRCODE='55000'; END IF;
 v_now:=clock_timestamp();
 UPDATE public.maintenance_work_orders SET assigned_person_id=p_person,assigned_to_name=label,workshop_site=coalesce(w.workshop_site,site),updated_at=v_now AT TIME ZONE 'UTC'
 WHERE id=w.id AND organization_id=p_org RETURNING * INTO w;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
 VALUES(p_org,w.id,w.canonical_asset_id,'person_assigned',v_now,a,p.full_name,'operational_maintenance_reviews',p_review::text,'Responsable asignado al crear OT desde revisión',
 jsonb_build_object('person_id',p_person,'person_name',label,'review_id',p_review,'initial_assignment_recovery',replay));
 RETURN jsonb_build_object('data',to_jsonb(w),'reviewStatus',review.status,'idempotentReplay',replay);
END;$fn$;

-- Replace only verified review-candidate source fragments; preserve all prior
-- explicit scope, planning conflicts, expected preimage and audit logic.
DO $patch$
DECLARE def text; needle text; patched text;
BEGIN
 SELECT pg_get_functiondef(to_regprocedure('public.motil_patch_work_order_preview_v2(uuid,uuid,jsonb,jsonb)')) INTO def;
 needle:=$pre$IF p_values?'assigned_person_id' THEN$pre$;
 IF def IS NULL OR length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'ASSIGNMENT_LIFECYCLE_PREIMAGE_MISMATCH'; END IF;
 patched:=replace(def,needle,needle||E'\n  PERFORM public.motil_validate_assignment_target_v2(p_org,p_ot,next_person,a,true);');
 EXECUTE patched;
 ALTER FUNCTION public.motil_patch_work_order_preview_v2(uuid,uuid,jsonb,jsonb) SECURITY DEFINER;
 SELECT pg_get_functiondef(to_regprocedure('public.motil_planning_replan_preview_v1(uuid,uuid,date,uuid,jsonb)')) INTO def;
 needle:=$pre$IF p_assigned IS NOT NULL THEN$pre$;
 IF def IS NULL OR length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'ASSIGNMENT_PLANNING_PREIMAGE_MISMATCH'; END IF;
 patched:=replace(def,needle,$add$IF w.assigned_person_id IS DISTINCT FROM p_assigned THEN
  PERFORM public.motil_validate_assignment_target_v2(p_org,p_ot,p_assigned,a,true);
 END IF;
 IF p_assigned IS NOT NULL THEN$add$);
 EXECUTE patched;
 ALTER FUNCTION public.motil_planning_replan_preview_v1(uuid,uuid,date,uuid,jsonb) SECURITY DEFINER;
END;$patch$;

-- Prevent unqualified direct assignment service-role updates. This is not
-- a broad claim against privileged DB owners or unconverted creation writers.
CREATE OR REPLACE FUNCTION public.motil_gate_assignment_preview_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE trusted_owner name;
BEGIN
 IF OLD.assigned_person_id IS NOT DISTINCT FROM NEW.assigned_person_id AND OLD.assigned_to_name IS NOT DISTINCT FROM NEW.assigned_to_name AND OLD.workshop_site IS NOT DISTINCT FROM NEW.workshop_site THEN RETURN NEW; END IF;
 SELECT pg_get_userbyid(proowner) INTO trusted_owner FROM pg_proc WHERE oid=to_regprocedure('public.motil_assign_work_order_person_preview_v2(uuid,uuid,uuid,jsonb)');
 IF trusted_owner IS NULL OR current_user IS DISTINCT FROM trusted_owner THEN RAISE EXCEPTION 'ASSIGNMENT_RPC_REQUIRED' USING ERRCODE='42501'; END IF;
 IF OLD.created_by IS NULL OR lower(coalesce(OLD.status,'')) NOT IN ('open','assigned','pending','planned') OR OLD.timer_status IS DISTINCT FROM 'idle' OR OLD.timer_start_time IS NOT NULL OR OLD.start_date IS NOT NULL OR OLD.closed_at IS NOT NULL
  OR greatest(coalesce(OLD.total_timer_seconds,0),coalesce(OLD.total_timer_minutes,0)*60)>0
  OR EXISTS(SELECT 1 FROM public.work_order_closure_cost_snapshots WHERE organization_id=OLD.organization_id AND work_order_id=OLD.id)
 THEN RAISE EXCEPTION 'ASSIGNMENT_ORDER_FROZEN' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END;$fn$;
CREATE TRIGGER motil_gate_assignment_preview_v2 BEFORE UPDATE OF assigned_person_id,assigned_to_name,workshop_site ON public.maintenance_work_orders FOR EACH ROW EXECUTE FUNCTION public.motil_gate_assignment_preview_v2();

REVOKE ALL ON FUNCTION public.motil_assignment_person_name_v2(uuid,uuid,text,boolean),public.motil_lock_assignment_parent_v2(uuid,uuid),public.motil_validate_assignment_target_v2(uuid,uuid,uuid,uuid,boolean),public.motil_apply_assignment_v2(uuid,uuid,uuid,jsonb,boolean),public.motil_gate_assignment_preview_v2() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.assign_work_order_person(uuid,uuid,uuid),public.motil_assign_work_order_person_preview_v2(uuid,uuid,uuid,jsonb),public.motil_create_review_work_order_assigned_preview_v2(uuid,uuid,uuid,uuid,uuid,text,text,text,date,text),public.motil_assignment_preview_ready_v2(),public.motil_patch_work_order_preview_v2(uuid,uuid,jsonb,jsonb),public.motil_planning_replan_preview_v1(uuid,uuid,date,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.assign_work_order_person(uuid,uuid,uuid),public.motil_assign_work_order_person_preview_v2(uuid,uuid,uuid,jsonb),public.motil_create_review_work_order_assigned_preview_v2(uuid,uuid,uuid,uuid,uuid,text,text,text,date,text),public.motil_assignment_preview_ready_v2(),public.motil_patch_work_order_preview_v2(uuid,uuid,jsonb,jsonb),public.motil_planning_replan_preview_v1(uuid,uuid,date,uuid,jsonb) TO service_role;
COMMIT;
