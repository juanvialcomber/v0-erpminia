-- REVIEW CANDIDATE ONLY — not a Supabase migration.
-- Requires the separately approved 20261222144500/150500/153200 reconciliation,
-- writer-transaction review and atomic cutover. Test only in disposable databases.
BEGIN;

-- Exact deployed timer contract, with the clock captured after acquiring the row lock.
CREATE OR REPLACE FUNCTION public.update_work_order_timer(p_organization_id uuid, p_work_order_id uuid, p_action text, p_actor_id uuid DEFAULT NULL::uuid, p_actor_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_wo public.maintenance_work_orders%rowtype;
  v_now timestamptz;
  v_new_status text;
  v_new_start timestamptz;
  v_total_seconds integer;
  v_elapsed_seconds integer := 0;
  v_total_minutes integer;
  v_pause_reason text;
  v_summary text;
begin
  if p_action not in ('play', 'pause', 'resume', 'terminate') then
    raise exception 'Invalid timer action: %', p_action using errcode = '22023';
  end if;

  v_pause_reason := nullif(trim(coalesce(p_notes, '')), '');
  if p_action = 'pause' and v_pause_reason is null then
    raise exception 'Debes indicar por qué pausas la orden de trabajo.' using errcode = '22023';
  end if;

  select *
    into v_wo
    from public.maintenance_work_orders
   where id = p_work_order_id
     and organization_id = p_organization_id
   for update;

  if not found then
    raise exception 'Work order not found' using errcode = 'P0002';
  end if;

  -- Measure after the row lock, not at the start of a potentially waiting transaction.
  v_now := clock_timestamp();

  if p_action in ('play', 'resume') and v_wo.assigned_person_id is null then
    raise exception 'Asigne un responsable antes de iniciar el trabajo' using errcode = '55000';
  end if;

  if p_action in ('play', 'resume')
     and lower(coalesce(v_wo.status, '')) in ('completed', 'closed', 'cancelled', 'canceled') then
    raise exception 'No se puede iniciar trabajo sobre una OT finalizada o cancelada' using errcode = '55000';
  end if;

  v_new_status := coalesce(v_wo.timer_status, 'idle');
  v_new_start := v_wo.timer_start_time;
  v_total_seconds := greatest(
    coalesce(v_wo.total_timer_seconds, 0),
    coalesce(v_wo.total_timer_minutes, 0) * 60
  );

  if p_action = 'play' then
    if v_new_status <> 'idle' then
      raise exception 'Timer can only start from idle' using errcode = '55000';
    end if;
    v_new_status := 'running';
    v_new_start := v_now;
    v_summary := 'Temporizador de trabajo iniciado';
  elsif p_action = 'pause' then
    if v_new_status <> 'running' or v_new_start is null then
      raise exception 'Timer can only pause while running' using errcode = '55000';
    end if;
    v_elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - v_new_start)))::integer);
    v_total_seconds := v_total_seconds + v_elapsed_seconds;
    v_new_status := 'paused';
    v_new_start := null;
    v_summary := 'Trabajo pausado: ' || v_pause_reason;
  elsif p_action = 'resume' then
    if v_new_status <> 'paused' then
      raise exception 'Timer can only resume from paused' using errcode = '55000';
    end if;
    v_new_status := 'running';
    v_new_start := v_now;
    v_summary := 'Temporizador de trabajo reanudado';
  elsif p_action = 'terminate' then
    if v_new_status not in ('running', 'paused') then
      raise exception 'Timer can only terminate while running or paused' using errcode = '55000';
    end if;
    if v_new_status = 'running' and v_new_start is not null then
      v_elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - v_new_start)))::integer);
      v_total_seconds := v_total_seconds + v_elapsed_seconds;
    end if;
    v_new_status := 'idle';
    v_new_start := null;
    v_summary := 'Temporizador de trabajo finalizado';
  end if;

  v_total_minutes := floor(v_total_seconds::numeric / 60)::integer;

  update public.maintenance_work_orders
     set timer_status = v_new_status,
         timer_start_time = v_new_start,
         total_timer_seconds = v_total_seconds,
         total_timer_minutes = v_total_minutes,
         actual_duration_hours = v_total_seconds::numeric / 3600,
         updated_at = v_now
   where id = p_work_order_id
     and organization_id = p_organization_id;

  insert into public.work_order_events (
    organization_id,
    work_order_id,
    canonical_asset_id,
    event_type,
    event_at,
    actor_id,
    actor_name,
    source_table,
    source_record_id,
    summary,
    payload
  ) values (
    p_organization_id,
    p_work_order_id,
    v_wo.canonical_asset_id,
    'timer_' || p_action,
    v_now,
    p_actor_id,
    nullif(trim(coalesce(p_actor_name, '')), ''),
    'public.maintenance_work_orders',
    p_work_order_id::text,
    v_summary,
    jsonb_build_object(
      'action', p_action,
      'previous_status', coalesce(v_wo.timer_status, 'idle'),
      'new_status', v_new_status,
      'elapsed_seconds', v_elapsed_seconds,
      'total_seconds', v_total_seconds,
      'elapsed_minutes', floor(v_elapsed_seconds::numeric / 60)::integer,
      'total_minutes', v_total_minutes,
      'notes', v_pause_reason
    )
  );

  return jsonb_build_object(
    'ok', true,
    'action', p_action,
    'timer_status', v_new_status,
    'timer_start_time', v_new_start,
    'total_seconds', v_total_seconds,
    'total_minutes', v_total_minutes,
    'total_hours', round((v_total_seconds::numeric / 3600), 3)
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.close_work_order_safely_v2(
 p_organization_id uuid,p_work_order_id uuid,p_request_id uuid,
 p_actual_duration_hours numeric,p_root_cause text,p_preventive_actions text,
 p_set_root_cause boolean,p_set_preventive_actions boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $fn$
DECLARE
 w public.maintenance_work_orders%ROWTYPE;
 v_actor uuid; v_role text; v_people uuid[]; v_assigned boolean; v_delegated boolean:=false;
 v_grant_start timestamptz; v_grant_end timestamptz; v_now timestamptz;
 v_decl public.work_order_events%ROWTYPE;
 v_usage_count bigint; v_linked_count bigint; v_waste_count bigint; v_activity_count bigint; v_photo_count bigint;
 v_optional boolean:=false; v_timer_hours numeric; v_hours numeric; v_before_event bigint; v_event_id bigint; v_closed uuid;
 v_request_text text; v_result jsonb;
BEGIN
 IF p_organization_id IS NULL OR p_work_order_id IS NULL OR p_request_id IS NULL
    OR p_set_root_cause IS NULL OR p_set_preventive_actions IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO w FROM public.maintenance_work_orders WHERE id=p_work_order_id AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 v_actor:=public.current_application_user_id();
 SELECT p.role INTO v_role FROM public.profiles p
 WHERE p.id=v_actor AND p.organization_id=w.organization_id AND lower(coalesce(p.status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR v_actor IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 -- Return only the same actor's exact committed request; never invoke closure twice.
 v_request_text:=p_request_id::text;
 IF w.status='completed' THEN
   SELECT jsonb_build_object('order_id',w.id,'event_id',e.id,'actual_duration_hours',e.payload->'actual_duration_hours','idempotent',true,'request_id',v_request_text)
     INTO v_result FROM public.work_order_events e WHERE e.organization_id=w.organization_id AND e.work_order_id=w.id
       AND e.event_type='work_order_closed' AND e.actor_id=v_actor AND e.payload->>'closure_protocol'='atomic_v2'
       AND e.payload->>'request_id'=v_request_text
       AND e.id=(SELECT max(latest.id) FROM public.work_order_events latest WHERE latest.organization_id=w.organization_id AND latest.work_order_id=w.id AND latest.event_type='work_order_closed') ORDER BY e.id DESC LIMIT 1;
   IF v_result IS NOT NULL AND w.closed_by=v_actor THEN RETURN v_result; END IF;
   RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.work_order_events e WHERE e.organization_id=w.organization_id AND e.work_order_id=w.id AND e.event_type='work_order_closed' AND e.payload->>'closure_protocol'='atomic_v2' AND e.payload->>'request_id'=v_request_text) THEN
   RAISE EXCEPTION 'CLOSE_REQUEST_ALREADY_CONSUMED' USING ERRCODE='55000';
 END IF;
 IF w.status IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 v_now:=clock_timestamp();
 SELECT array_agg(p.id) INTO v_people FROM (SELECT pe.id FROM public.people pe
   WHERE pe.organization_id=w.organization_id AND pe.employment_status='active'
   AND (pe.profile_id=v_actor OR pe.profile_id IN (SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=v_actor))
   ORDER BY pe.id LIMIT 2 FOR SHARE) p;
 IF coalesce(cardinality(v_people),0)<>1 THEN RAISE EXCEPTION 'CLOSE_IDENTITY_UNCONFIRMED' USING ERRCODE='42501'; END IF;
 v_assigned:=w.assigned_person_id IS NOT NULL AND w.assigned_person_id=v_people[1];
 IF NOT v_assigned THEN
   IF v_role='jefe_mantencion' THEN
     SELECT d.authorized_at,d.expires_at INTO v_grant_start,v_grant_end FROM public.work_order_close_delegations d
       WHERE d.organization_id=w.organization_id AND d.work_order_id=w.id AND d.supervisor_profile_id=v_actor FOR SHARE;
   ELSIF v_role='tecnico' THEN
     SELECT d.authorized_at,d.expires_at INTO v_grant_start,v_grant_end FROM public.work_order_close_technician_handoffs d
       WHERE d.organization_id=w.organization_id AND d.work_order_id=w.id AND d.technician_profile_id=v_actor FOR SHARE;
   END IF;
   v_now:=clock_timestamp();
   v_delegated:=v_grant_start IS NOT NULL AND v_grant_end IS NOT NULL AND v_grant_start<=v_now AND v_now<v_grant_end;
   IF NOT v_delegated THEN RAISE EXCEPTION 'CLOSE_DELEGATION_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 IF lower(coalesce(w.work_type,'')) IN ('preventive','preventivo') AND w.scheduled_date IS NOT NULL THEN
   IF to_regprocedure('public.motil_scheduled_preventive_close_ready_v1()') IS NULL THEN
     RAISE EXCEPTION 'CLOSE_SCHEMA_RECONCILIATION_REQUIRED' USING ERRCODE='55000';
   END IF;
   EXECUTE 'SELECT public.motil_scheduled_preventive_close_ready_v1()' INTO v_optional;
   IF v_optional IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_SCHEMA_RECONCILIATION_REQUIRED' USING ERRCODE='55000'; END IF;
 END IF;
 SELECT count(*) INTO v_photo_count FROM public.work_order_evidence_files e WHERE e.organization_id=w.organization_id AND e.work_order_id=w.id AND e.evidence_type='photo';
 IF v_photo_count<1 THEN RAISE EXCEPTION 'CLOSE_PHOTO_REQUIRED' USING ERRCODE='55000'; END IF;
 SELECT * INTO v_decl FROM public.work_order_events e WHERE e.organization_id=w.organization_id AND e.work_order_id=w.id AND e.event_type='fluid_closure_declared'
   ORDER BY e.event_at DESC,e.id DESC LIMIT 1;
 SELECT count(*) INTO v_usage_count FROM public.maintenance_fluid_usage_records u WHERE u.organization_id=w.organization_id AND u.work_order_id=w.id;
 SELECT count(*) INTO v_waste_count FROM public.maintenance_waste_records z WHERE z.organization_id=w.organization_id AND z.work_order_id=w.id;
 SELECT count(*) INTO v_activity_count FROM public.work_order_events e WHERE e.organization_id=w.organization_id AND e.work_order_id=w.id AND e.event_type IN ('waste_generated','fluid_usage_reported','fluid_closure_declared');
 SELECT count(DISTINCT u.id) INTO v_linked_count FROM public.maintenance_fluid_usage_records u
 JOIN public.work_order_events e ON e.organization_id=u.organization_id AND e.work_order_id=u.work_order_id AND e.event_type='waste_generated'
    AND e.source_table='maintenance_waste_records' AND e.payload->>'source_fluid_usage_id'=u.id::text
 JOIN public.maintenance_waste_records z ON z.organization_id=u.organization_id AND z.work_order_id=u.work_order_id AND z.id::text=e.source_record_id
 WHERE u.organization_id=w.organization_id AND u.work_order_id=w.id;
 IF NOT (v_optional AND v_assigned AND v_decl.id IS NULL AND v_usage_count=0 AND v_waste_count=0 AND v_activity_count=0) THEN
   IF v_decl.id IS NULL OR v_decl.actor_id IS DISTINCT FROM v_actor OR v_decl.payload->'declaration_post_close'='true'::jsonb
      OR jsonb_typeof(v_decl.payload->'fluids_used') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(v_decl.payload->'fluid_usage_count') IS DISTINCT FROM 'number'
      OR jsonb_typeof(v_decl.payload->'linked_waste_count') IS DISTINCT FROM 'number' THEN
     RAISE EXCEPTION 'CLOSE_FLUID_DECLARATION_REQUIRED' USING ERRCODE='55000';
   END IF;
   IF (v_decl.payload->>'fluid_usage_count')::numeric<>v_usage_count OR
      (v_decl.payload->>'linked_waste_count')::numeric<>v_linked_count OR
      (v_decl.payload->>'fluids_used')::boolean IS DISTINCT FROM (v_usage_count>0)
      OR EXISTS(SELECT 1 FROM public.maintenance_fluid_usage_records u WHERE u.organization_id=w.organization_id AND u.work_order_id=w.id AND (u.created_at>v_decl.event_at OR u.updated_at>v_decl.event_at))
      OR EXISTS(SELECT 1 FROM public.maintenance_waste_records z WHERE z.organization_id=w.organization_id AND z.work_order_id=w.id AND (z.created_at>v_decl.event_at OR z.updated_at>v_decl.event_at))
   THEN RAISE EXCEPTION 'CLOSE_FLUID_DECLARATION_STALE' USING ERRCODE='55000'; END IF;
   IF (v_usage_count=0 AND v_decl.payload->>'waste_status' IS DISTINCT FROM 'not_applicable') OR
      (v_usage_count>0 AND coalesce(v_decl.payload->>'waste_status','') NOT IN ('linked','none_recovered')) OR
      (v_decl.payload->>'waste_status'='linked' AND v_linked_count<1) OR
      (v_decl.payload->>'waste_status'='none_recovered' AND v_linked_count<>0)
   THEN RAISE EXCEPTION 'CLOSE_WASTE_DECLARATION_INVALID' USING ERRCODE='55000'; END IF;
   IF v_assigned AND v_decl.payload->'declared_by_assigned_executor' IS DISTINCT FROM 'true'::jsonb THEN
     RAISE EXCEPTION 'CLOSE_DECLARATION_ACTOR_DENIED' USING ERRCODE='42501';
   END IF;
   IF v_delegated AND (v_decl.payload->'declared_by_assigned_executor' IS DISTINCT FROM 'false'::jsonb
     OR (v_role='tecnico' AND v_decl.payload->'declared_by_closure_technician' IS DISTINCT FROM 'true'::jsonb)
     OR (v_role='jefe_mantencion' AND v_decl.payload->'declared_by_closure_supervisor' IS DISTINCT FROM 'true'::jsonb)
     OR v_decl.event_at<v_grant_start OR v_decl.event_at>=v_grant_end) THEN
     RAISE EXCEPTION 'CLOSE_DECLARATION_ACTOR_DENIED' USING ERRCODE='42501';
   END IF;
 END IF;
 IF p_actual_duration_hours IS NOT NULL AND (p_actual_duration_hours::text IN ('NaN','Infinity','-Infinity') OR p_actual_duration_hours<0) THEN RAISE EXCEPTION 'CLOSE_DURATION_INVALID' USING ERRCODE='22023'; END IF;
 IF v_delegated AND (w.timer_status<>'idle' OR coalesce(w.actual_duration_hours,0)<=0) THEN RAISE EXCEPTION 'CLOSE_DELEGATED_TIMER_REQUIRED' USING ERRCODE='55000'; END IF;
 -- Same transaction: timer function owns its event/status contract.
 IF w.timer_status IN ('running','paused') THEN
   PERFORM public.update_work_order_timer(w.organization_id,w.id,'terminate',v_actor,NULL,'Cierre de OT');
 ELSIF w.timer_status IS DISTINCT FROM 'idle' THEN RAISE EXCEPTION 'CLOSE_TIMER_UNVERIFIED' USING ERRCODE='55000'; END IF;
 SELECT actual_duration_hours INTO v_timer_hours FROM public.maintenance_work_orders WHERE id=w.id AND organization_id=w.organization_id;
 IF v_timer_hours::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'CLOSE_DURATION_INVALID' USING ERRCODE='22023'; END IF;
 v_hours:=CASE WHEN v_delegated THEN coalesce(v_timer_hours,0) ELSE greatest(coalesce(v_timer_hours,0),coalesce(p_actual_duration_hours,0)) END;
 IF v_hours<=0 THEN RAISE EXCEPTION 'CLOSE_MEASURED_DURATION_REQUIRED' USING ERRCODE='55000'; END IF;
 UPDATE public.maintenance_work_orders SET actual_duration_hours=v_hours,
   root_cause=CASE WHEN p_set_root_cause THEN p_root_cause ELSE root_cause END,
   preventive_actions=CASE WHEN p_set_preventive_actions THEN p_preventive_actions ELSE preventive_actions END,
   updated_at=clock_timestamp() WHERE id=w.id AND organization_id=w.organization_id AND status='in_progress';
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 SELECT coalesce(max(id),0) INTO v_before_event FROM public.work_order_events WHERE organization_id=w.organization_id AND work_order_id=w.id;
 -- Do not replace the canonical lifecycle/cost/runtime/standard-plan guards and receipt creation.
 v_closed:=public.close_work_order_safely(w.id);
 IF v_closed IS DISTINCT FROM w.id THEN RAISE EXCEPTION 'CLOSE_RECEIPT_UNCONFIRMED'; END IF;
 SELECT e.id INTO STRICT v_event_id FROM public.work_order_events e WHERE e.organization_id=w.organization_id AND e.work_order_id=w.id
    AND e.event_type='work_order_closed' AND e.actor_id=v_actor AND e.id>v_before_event;
 UPDATE public.work_order_events SET payload=payload||jsonb_build_object('closure_protocol','atomic_v2','request_id',v_request_text,
   'fluid_declaration_id',v_decl.id,'fluid_usage_count',v_usage_count,'linked_waste_count',v_linked_count,'photo_count',v_photo_count,
   'actual_duration_hours',v_hours,'availability_status','insufficient_evidence') WHERE id=v_event_id;
 UPDATE public.work_order_supervisor_reviews SET status='pending',resubmitted_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE organization_id=w.organization_id AND work_order_id=w.id AND status='rejected';
 RETURN jsonb_build_object('order_id',w.id,'event_id',v_event_id,'actual_duration_hours',v_hours,'idempotent',false,'request_id',v_request_text);
END;$fn$;
REVOKE ALL ON FUNCTION public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean) TO service_role;

-- Shared parent lock for closure-critical child writers. Preserve explicit downstream
-- updates to legacy closed orders; the newly committed closure receipt is immutable
-- as evidence. Audit multi-statement writers and cost-source locks before activation.
CREATE OR REPLACE FUNCTION public.motil_close_evidence_parent_lock_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $lock$
DECLARE v_org uuid; v_order uuid;
BEGIN
 IF TG_OP='DELETE' THEN v_org:=OLD.organization_id; v_order:=OLD.work_order_id;
 ELSE
   v_org:=NEW.organization_id; v_order:=NEW.work_order_id;
   IF TG_OP='UPDATE' AND (OLD.organization_id IS DISTINCT FROM v_org OR OLD.work_order_id IS DISTINCT FROM v_order) THEN
     RAISE EXCEPTION 'CLOSE_EVIDENCE_REPARENT_REQUIRES_REVIEW' USING ERRCODE='55000';
   END IF;
 END IF;
 PERFORM 1 FROM public.maintenance_work_orders WHERE id=v_order AND organization_id=v_org FOR UPDATE;
 IF NOT FOUND AND TG_OP<>'DELETE' THEN RAISE EXCEPTION 'CLOSE_EVIDENCE_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;$lock$;
-- Trigger installation is deliberately separate: prove all existing writers,
-- legitimate post-close corrections, and direct table-write guards in isolation.
COMMIT;
