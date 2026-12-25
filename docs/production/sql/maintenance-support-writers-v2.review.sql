-- MB-11 REVIEW ONLY: support roster and audit event share parent transaction.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_change_work_order_support_preview_v2(
 p_org uuid,p_ot uuid,p_action text,p_person uuid,p_hours text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $support$
DECLARE a uuid; w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; pe public.people%ROWTYPE; roster jsonb; existing jsonb; next_roster jsonb; hrs numeric; cargo text; site text; title text; match_sites text[]; prior_hours numeric;
BEGIN
 a:=public.motil_lock_execution_writer_v1(p_org,p_ot);
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 SELECT * INTO STRICT p FROM public.profiles WHERE organization_id=p_org AND id=a FOR SHARE;
 IF NOT (coalesce(p.role IN ('admin','superadmin','super_admin'),false) OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('add_support','remove_support','set_support_hours') OR p_person IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 roster:=w.support_people;
 -- Preserve legacy facts: malformed or duplicate entries are review blockers,
 -- never normalized away by a new support action.
 IF jsonb_typeof(roster) IS DISTINCT FROM 'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(roster) r WHERE jsonb_typeof(r) IS DISTINCT FROM 'object' OR coalesce(r->>'person_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR nullif(btrim(r->>'full_name'),'') IS NULL OR (r?'worked_hours' AND (jsonb_typeof(r->'worked_hours') IS DISTINCT FROM 'number' OR (r->>'worked_hours') !~ '^\d{1,4}(\.\d{1,2})?$'))) OR
    (SELECT count(*) FROM jsonb_array_elements(roster))<>(SELECT count(DISTINCT lower(r->>'person_id')) FROM jsonb_array_elements(roster) r)
 THEN RAISE EXCEPTION 'SUPPORT_ROSTER_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(roster) r WHERE r?'worked_hours' AND ((r->>'worked_hours')::numeric<=0 OR (r->>'worked_hours')::numeric>1000)) THEN RAISE EXCEPTION 'SUPPORT_ROSTER_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
 SELECT r INTO existing FROM jsonb_array_elements(roster) r WHERE lower(r->>'person_id')=p_person::text;
 IF existing?'worked_hours' THEN prior_hours:=(existing->>'worked_hours')::numeric; END IF;
 IF p_hours IS NOT NULL THEN
   IF replace(btrim(p_hours),',','.') !~ '^\d{1,4}(\.\d{1,2})?$' THEN RAISE EXCEPTION 'SUPPORT_HOURS_INVALID' USING ERRCODE='22023'; END IF;
   hrs:=replace(btrim(p_hours),',','.')::numeric;
   IF hrs<=0 OR hrs>1000 THEN RAISE EXCEPTION 'SUPPORT_HOURS_INVALID' USING ERRCODE='22023'; END IF;
 END IF;
 IF (p_action='set_support_hours' OR p_hours IS NOT NULL) AND EXISTS(SELECT 1 FROM public.work_order_labor_entries WHERE organization_id=p_org AND work_order_id=p_ot AND technician_id=p_person) THEN RAISE EXCEPTION 'SUPPORT_HAS_CANONICAL_LABOR' USING ERRCODE='55000'; END IF;
 IF p_action='remove_support' THEN
   IF prior_hours IS NOT NULL THEN RAISE EXCEPTION 'SUPPORT_HAS_RECORDED_HOURS' USING ERRCODE='55000'; END IF;
   IF existing IS NULL THEN RETURN roster; END IF;
   SELECT coalesce(jsonb_agg(r ORDER BY idx),'[]'::jsonb) INTO next_roster FROM jsonb_array_elements(roster) WITH ORDINALITY AS arr(r,idx) WHERE lower(r->>'person_id')<>p_person::text;
 ELSIF p_person=w.assigned_person_id THEN RAISE EXCEPTION 'SUPPORT_ASSIGNED_RESPONSIBLE' USING ERRCODE='22023';
 ELSIF p_action='set_support_hours' THEN
   IF existing IS NULL OR hrs IS NULL THEN RAISE EXCEPTION 'SUPPORT_HOURS_INVALID' USING ERRCODE='22023'; END IF;
   IF prior_hours IS NOT DISTINCT FROM hrs THEN RETURN roster; END IF;
   SELECT jsonb_agg(CASE WHEN lower(r->>'person_id')=p_person::text THEN r||jsonb_build_object('worked_hours',hrs) ELSE r END ORDER BY idx) INTO next_roster FROM jsonb_array_elements(roster) WITH ORDINALITY AS arr(r,idx);
 ELSE
   IF existing IS NOT NULL THEN
     IF hrs IS NOT NULL AND prior_hours IS DISTINCT FROM hrs THEN RAISE EXCEPTION 'SUPPORT_ALREADY_EXISTS' USING ERRCODE='22023'; END IF;
     RETURN roster;
   END IF;
   IF jsonb_array_length(roster)>=32 THEN RAISE EXCEPTION 'SUPPORT_LIMIT' USING ERRCODE='22023'; END IF;
   SELECT * INTO pe FROM public.people WHERE organization_id=p_org AND id=p_person AND employment_status='active' FOR SHARE;
   IF NOT FOUND OR nullif(btrim(pe.full_name),'') IS NULL THEN RAISE EXCEPTION 'LABOR_WORKER_INVALID' USING ERRCODE='22023'; END IF;
   SELECT lower(btrim(c.name)) INTO cargo FROM public.cargos c WHERE c.id=p.cargo_id;
   site:=CASE cargo WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
   title:=translate(lower(coalesce(pe.role_title,'')),'áéíóúü','aeiouu');
   IF site IS NOT NULL AND title ~ '(\mmina\M|\mmecanico\M|\mtaller\M)' THEN
     SELECT array_agg(m.site) INTO match_sites FROM (VALUES ('Don Jaime','\mdon\s+jaime\M'),('San Pedro','\msan\s+pedro\M'),('Peumo','\mpeumo\M')) m(site,pattern) WHERE title~m.pattern;
     IF coalesce(cardinality(match_sites),0)>1 OR (cardinality(match_sites)=1 AND match_sites[1]<>site) THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
   END IF;
   next_roster:=roster||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('person_id',p_person,'full_name',btrim(pe.full_name),'worked_hours',hrs)));
 END IF;
 UPDATE public.maintenance_work_orders SET support_people=next_roster,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE organization_id=p_org AND id=p_ot;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'work_order_updated',clock_timestamp(),a,'maintenance_work_orders',p_ot::text,
  CASE p_action WHEN 'add_support' THEN 'Apoyo agregado a la orden' WHEN 'remove_support' THEN 'Apoyo retirado de la orden' ELSE 'Horas del apoyo actualizadas' END,
  jsonb_build_object('changed_fields',jsonb_build_array('support_people'),'person_id',p_person,'operation',p_action,'worked_hours',hrs,'previous_worked_hours',prior_hours));
 RETURN next_roster;
END;$support$;
REVOKE ALL ON FUNCTION public.motil_change_work_order_support_preview_v2(uuid,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_change_work_order_support_preview_v2(uuid,uuid,text,uuid,text) TO service_role;
COMMIT;
