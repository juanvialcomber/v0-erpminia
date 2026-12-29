CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1(p_org uuid,p_ot uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $lock$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; people_ids uuid[];
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT * INTO p FROM public.profiles WHERE id=a AND organization_id=p_org AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF lower(coalesce(w.status,'')) NOT IN ('open','assigned','pending','planned','in_progress','paused') THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 SELECT array_agg(q.id) INTO people_ids FROM (SELECT pe.id FROM public.people pe
 WHERE pe.organization_id=p_org AND pe.employment_status='active' AND (pe.profile_id=a OR pe.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 IF NOT (coalesce(cardinality(people_ids)=1 AND people_ids[1]=w.assigned_person_id,false)
    OR (p.role IS DISTINCT FROM 'tecnico' AND (p.role IN ('admin','superadmin','super_admin') OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')))) THEN
   RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501';
 END IF;
 RETURN a;
END;$lock$;

REVOKE ALL ON FUNCTION public.motil_lock_execution_writer_v1(uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_lock_execution_writer_v1(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_record_runtime_evidence_preview_v2(p_org uuid, p_work_order_id uuid, p_meter_hours numeric DEFAULT NULL::numeric, p_recorded_at timestamp with time zone DEFAULT now(), p_unavailable_reason text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_wo public.maintenance_work_orders%rowtype; v_actor uuid; v_reading_id uuid; v_evidence_id uuid;
begin
  v_actor:=public.motil_lock_execution_writer_v1(p_org,p_work_order_id);
  select * into v_wo from public.maintenance_work_orders where id=p_work_order_id and organization_id=p_org for update;
  if not found then raise exception 'Orden no encontrada'; end if;
  if v_wo.canonical_asset_id is null then raise exception 'La orden no tiene activo canónico'; end if;

  if p_meter_hours is not null then
    if p_meter_hours < 0 OR p_meter_hours::text IN ('NaN','Infinity','-Infinity') then raise exception 'El horómetro no puede ser negativo'; end if;
    insert into public.asset_runtime_readings(organization_id,canonical_asset_id,meter_hours,recorded_at,source_type,source_reference,notes,recorded_by)
    values(v_wo.organization_id,v_wo.canonical_asset_id,p_meter_hours,coalesce(p_recorded_at,now()),'manual','work_order_close:'||p_work_order_id::text,p_notes,v_actor)
    returning id into v_reading_id;
    insert into public.work_order_runtime_evidence(organization_id,work_order_id,canonical_asset_id,evidence_status,runtime_reading_id,unavailable_reason,notes,recorded_by,recorded_at,updated_at)
    values(v_wo.organization_id,p_work_order_id,v_wo.canonical_asset_id,'meter_reading',v_reading_id,null,p_notes,v_actor,now(),now())
    on conflict (work_order_id) do update set canonical_asset_id=excluded.canonical_asset_id,evidence_status='meter_reading',runtime_reading_id=excluded.runtime_reading_id,unavailable_reason=null,notes=excluded.notes,recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at,updated_at=now()
    returning id into v_evidence_id;
  else
    if nullif(trim(coalesce(p_unavailable_reason,'')),'') is null then raise exception 'Indica por qué el horómetro no está disponible'; end if;
    insert into public.work_order_runtime_evidence(organization_id,work_order_id,canonical_asset_id,evidence_status,runtime_reading_id,unavailable_reason,notes,recorded_by,recorded_at,updated_at)
    values(v_wo.organization_id,p_work_order_id,v_wo.canonical_asset_id,'not_available',null,trim(p_unavailable_reason),p_notes,v_actor,now(),now())
    on conflict (work_order_id) do update set canonical_asset_id=excluded.canonical_asset_id,evidence_status='not_available',runtime_reading_id=null,unavailable_reason=excluded.unavailable_reason,notes=excluded.notes,recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at,updated_at=now()
    returning id into v_evidence_id;
  end if;
  insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
  values(v_wo.organization_id,p_work_order_id,v_wo.canonical_asset_id,'runtime_evidence_recorded',v_actor,'work_order_runtime_evidence',v_evidence_id::text,'Evidencia de horómetro registrada para cierre',jsonb_build_object('status',case when v_reading_id is null then 'not_available' else 'meter_reading' end,'runtime_reading_id',v_reading_id));
  return v_evidence_id;
end $function$
;

REVOKE ALL ON FUNCTION public.motil_record_runtime_evidence_preview_v2(uuid, uuid, numeric, timestamp with time zone, text, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_record_runtime_evidence_preview_v2(uuid, uuid, numeric, timestamp with time zone, text, text) TO service_role;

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

REVOKE ALL ON FUNCTION public.motil_assert_start_admission_preview_v1(uuid, uuid, uuid, uuid, text, date, boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_assert_start_admission_preview_v1(uuid, uuid, uuid, uuid, text, date, boolean) TO service_role;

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

REVOKE ALL ON FUNCTION public.motil_field_action_preview_v2(uuid, uuid, uuid, text, text, text, timestamptz, timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_field_action_preview_v2(uuid, uuid, uuid, text, text, text, timestamptz, timestamptz) TO service_role;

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

REVOKE ALL ON FUNCTION public.motil_add_work_order_labor_preview_v2(uuid, uuid, uuid, numeric, numeric, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_add_work_order_labor_preview_v2(uuid, uuid, uuid, numeric, numeric, text) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_add_external_service_preview_v1(
 p_org uuid,p_ot uuid,p_provider text,p_description text,p_document text,p_service_date date,p_amount numeric,p_status text,p_notes text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $external$
DECLARE actor uuid; s public.work_order_external_services%ROWTYPE; asset uuid; p public.profiles%ROWTYPE;
BEGIN
 actor:=public.motil_lock_execution_writer_v1(p_org,p_ot);
 SELECT * INTO STRICT p FROM public.profiles WHERE organization_id=p_org AND id=actor FOR SHARE;
 IF NOT (coalesce(p.role IN ('admin','superadmin','super_admin'),false) OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 -- Never write while the legacy mirror can overwrite independent provenance.
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid='public.work_order_external_services'::regclass AND t.tgname='trg_sync_work_order_external_cost' AND t.tgenabled<>'D')
 THEN RAISE EXCEPTION 'EXTERNAL_COST_CUTOVER_REQUIRED' USING ERRCODE='55000'; END IF;
 IF nullif(btrim(p_provider),'') IS NULL OR nullif(btrim(p_description),'') IS NULL OR p_amount IS NULL OR p_amount<0 OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_status IS NULL OR p_status NOT IN ('pending','approved','completed') OR p_service_date IS NULL OR NOT isfinite(p_service_date)
 THEN RAISE EXCEPTION 'EXTERNAL_SERVICE_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.work_order_external_services(organization_id,work_order_id,provider_name,service_description,document_number,service_date,amount,status,notes,created_by)
 VALUES(p_org,p_ot,btrim(p_provider),btrim(p_description),nullif(btrim(p_document),''),p_service_date,p_amount,p_status,p_notes,actor) RETURNING * INTO s;
 SELECT canonical_asset_id INTO asset FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,asset,'external_service_recorded',actor,'work_order_external_services',s.id::text,'Servicio externo registrado',jsonb_build_object('service_id',s.id,'amount',s.amount,'status',s.status));
 RETURN to_jsonb(s);
END;$external$;

REVOKE ALL ON FUNCTION public.motil_add_external_service_preview_v1(uuid, uuid, text, text, text, date, numeric, text, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_add_external_service_preview_v1(uuid, uuid, text, text, text, date, numeric, text, text) TO service_role;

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

REVOKE ALL ON FUNCTION public.motil_change_work_order_support_preview_v2(uuid, uuid, text, uuid, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_change_work_order_support_preview_v2(uuid, uuid, text, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.motil_execution_part_preview_v1(
 p_org uuid,p_ot uuid,p_part uuid,p_action text,p_quantity integer,p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $part$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; ids uuid[]; part public.work_order_parts%ROWTYPE;
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);
 SELECT * INTO p FROM public.profiles WHERE organization_id=p_org AND id=a AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR NOT (coalesce(p.role IN ('admin','superadmin','super_admin'),false) OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF p.role='tecnico' THEN
   SELECT array_agg(q.id) INTO ids FROM (SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.employment_status='active' AND (pe.profile_id=a OR pe.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE) q;
   IF NOT coalesce(cardinality(ids)=1 AND ids[1]=w.assigned_person_id,false) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('install_part','return_part') OR p_quantity IS NULL OR p_quantity<=0 OR p_part IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF p_action='install_part' AND coalesce(w.status,'') NOT IN ('open','assigned','pending','planned','in_progress','paused','completed','closed') THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 IF p_action='return_part' AND coalesce(w.status,'') NOT IN ('open','assigned','pending','planned','in_progress','paused','completed','closed','cancelled','canceled') THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 SELECT * INTO part FROM public.work_order_parts WHERE organization_id=p_org AND work_order_id=p_ot AND id=p_part FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF p_action='install_part' THEN RETURN to_jsonb(public.install_work_order_part(p_org,p_part,p_quantity,a,NULL,p_notes)); END IF;
 RETURN to_jsonb(public.return_work_order_part(p_org,p_part,p_quantity,a,NULL,p_notes));
END;$part$;

REVOKE ALL ON FUNCTION public.motil_execution_part_preview_v1(uuid, uuid, uuid, text, integer, text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_execution_part_preview_v1(uuid, uuid, uuid, text, integer, text) TO service_role;
