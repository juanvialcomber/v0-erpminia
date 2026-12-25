-- MB-13 REVIEW ONLY; no new writes or migrations in production.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_offline_note_preview_ready_v1()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION public.motil_offline_note_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_offline_note_preview_ready_v1() TO service_role;
CREATE OR REPLACE FUNCTION public.motil_append_offline_note_preview_v1(p_org uuid,p_ot uuid,p_operation_id text,p_notes text,p_captured_at text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $note$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; ids uuid[]; existing public.work_order_events%ROWTYPE; matches int; op text; capture timestamptz; new_id bigint;
BEGIN
 IF public.motil_offline_note_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 -- Separate parent lock first; status and authorization are read under the lock.
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT * INTO p FROM public.profiles WHERE id=a AND organization_id=p_org AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);
 SELECT array_agg(q.id) INTO ids FROM(SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.employment_status='active' AND (pe.profile_id=a OR pe.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE)q;
 IF NOT (coalesce(cardinality(ids)=1 AND ids[1]=w.assigned_person_id,false) OR (p.role IS DISTINCT FROM 'tecnico' AND (p.role IN ('admin','superadmin','super_admin') OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')))) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF p_operation_id IS NULL OR p_operation_id!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR nullif(btrim(p_notes),'') IS NULL OR char_length(p_notes)>8000 OR p_captured_at IS NULL OR char_length(p_captured_at)>80 THEN RAISE EXCEPTION 'OFFLINE_NOTE_INVALID' USING ERRCODE='22023'; END IF;
 BEGIN capture:=p_captured_at::timestamptz; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'OFFLINE_NOTE_INVALID' USING ERRCODE='22023'; END;
 IF NOT isfinite(capture) OR capture>now()+interval '5 minutes' OR capture<now()-interval '30 days' THEN RAISE EXCEPTION 'OFFLINE_NOTE_CAPTURE_OUT_OF_RANGE' USING ERRCODE='55000'; END IF;
 op:=lower(p_operation_id);
 SELECT count(*) INTO matches FROM public.work_order_events e WHERE e.organization_id=p_org AND e.source_table='motil_offline_note' AND lower(e.source_record_id)=op;
 IF matches>1 THEN RAISE EXCEPTION 'OFFLINE_NOTE_CONFLICT' USING ERRCODE='55000'; END IF;
 IF matches=1 THEN
  SELECT * INTO existing FROM public.work_order_events e WHERE e.organization_id=p_org AND e.source_table='motil_offline_note' AND lower(e.source_record_id)=op;
  IF existing.work_order_id IS DISTINCT FROM p_ot OR existing.actor_id IS DISTINCT FROM a OR existing.payload->>'notes' IS DISTINCT FROM p_notes OR existing.payload->>'captured_at' IS DISTINCT FROM p_captured_at THEN RAISE EXCEPTION 'OFFLINE_NOTE_CONFLICT' USING ERRCODE='55000'; END IF;
  -- Exact prior receipt only, even if the OT is now terminal. No new evidence is written.
  RETURN jsonb_build_object('ok',true,'duplicate',true,'eventId',existing.id);
 END IF;
 IF lower(coalesce(w.status,'')) NOT IN('open','assigned','pending','planned','in_progress','paused') THEN RAISE EXCEPTION 'OFFLINE_NOTE_ORDER_CLOSED' USING ERRCODE='55000'; END IF;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'offline_field_note',capture,a,coalesce(nullif(trim(p.full_name),''),nullif(trim(p.email),'')),'motil_offline_note',op,'Nota de faena registrada sin conexión',jsonb_build_object('notes',p_notes,'captured_at',p_captured_at,'synchronized_at',now()))
 ON CONFLICT(organization_id,source_record_id) WHERE source_table='motil_offline_note' AND source_record_id IS NOT NULL DO NOTHING RETURNING id INTO new_id;
 IF new_id IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'eventId',new_id); END IF;
 -- Other parent can race for the same operation ID; the actual tenant unique index arbitrates.
 SELECT * INTO existing FROM public.work_order_events e WHERE e.organization_id=p_org AND e.source_table='motil_offline_note' AND e.source_record_id=op;
 IF NOT FOUND OR existing.work_order_id IS DISTINCT FROM p_ot OR existing.actor_id IS DISTINCT FROM a OR existing.payload->>'notes' IS DISTINCT FROM p_notes OR existing.payload->>'captured_at' IS DISTINCT FROM p_captured_at THEN RAISE EXCEPTION 'OFFLINE_NOTE_CONFLICT' USING ERRCODE='55000'; END IF;
 RETURN jsonb_build_object('ok',true,'duplicate',true,'eventId',existing.id);
END;$note$;
REVOKE ALL ON FUNCTION public.motil_append_offline_note_preview_v1(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_append_offline_note_preview_v1(uuid,uuid,text,text,text) TO service_role;
COMMIT;

