-- MB-11 REVIEW ONLY. Explicit path OT binding for installation/return; parent
-- lock before part lock, including legitimate reconciliation after closure.
BEGIN;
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
REVOKE ALL ON FUNCTION public.motil_execution_part_preview_v1(uuid,uuid,uuid,text,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_execution_part_preview_v1(uuid,uuid,uuid,text,integer,text) TO service_role;
COMMIT;
