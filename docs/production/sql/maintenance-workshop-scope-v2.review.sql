-- MB-11 REVIEW ONLY. Unified database-side workshop fence for candidates.
-- Apply only in an isolated fixture after MB-10 review SQL, never to production.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_assert_workshop_scope_preview_v1(p_org uuid,p_ot uuid,p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $site$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; cargo_name text; site text; ids uuid[];
BEGIN
 IF p_actor IS NULL OR public.current_application_user_id() IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE organization_id=p_org AND id=p_actor FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF p.cargo_id IS NULL THEN RETURN; END IF;
 SELECT lower(btrim(c.name)) INTO cargo_name FROM public.cargos c WHERE c.id=p.cargo_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 site:=CASE cargo_name WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
 IF site IS NULL THEN RETURN; END IF;
 -- Match resolveWorkshopHeadScope: direct active profile-person link, never
 -- organization-wide ED for a workshop head or an unclassified OT.
 SELECT array_agg(q.id) INTO ids FROM (SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.profile_id=p_actor AND pe.employment_status='active' ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 IF lower(coalesce(p.status,''))<>'active' OR coalesce(cardinality(ids),0)<>1 OR
    (CASE WHEN coalesce(w.workshop_site,'')<>'' THEN w.workshop_site IS DISTINCT FROM site ELSE w.assigned_person_id IS DISTINCT FROM ids[1] END)
 THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
END;$site$;
REVOKE ALL ON FUNCTION public.motil_assert_workshop_scope_preview_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_assert_workshop_scope_preview_v1(uuid,uuid,uuid) TO service_role;

-- Exact preimage guards: add scope under the already acquired parent lock,
-- preserving all MB-10 identity, grant, transaction and receipt logic.
DO $patch$
DECLARE patch record; def text; n int;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
 ('public.motil_lock_work_order_actor_preview_v1(uuid,uuid,boolean,boolean)', $old$IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;$old$, $extra$PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);$extra$),
 ('public.motil_commit_work_order_photo_v2(uuid,uuid,uuid,text,text,text,bigint,text,timestamptz,text)', $old$IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;$old$, $extra$PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);$extra$),
 ('public.motil_lock_execution_writer_v1(uuid,uuid)', $old$IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;$old$, $extra$PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);$extra$),
 ('public.motil_close_work_order_preview_v1(uuid,uuid,uuid,integer)', $old$IF v_actor IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;$old$, $extra$PERFORM public.motil_assert_workshop_scope_preview_v1(w.organization_id,w.id,v_actor);$extra$)
 ) AS v(signature,needle,addition) LOOP
  SELECT pg_get_functiondef(to_regprocedure(patch.signature)) INTO def;
  IF def IS NULL OR length(def)-length(replace(def,patch.needle,''))<>length(patch.needle) THEN RAISE EXCEPTION 'UNEXPECTED_SCOPE_PREIMAGE: %',patch.signature; END IF;
  EXECUTE replace(def,patch.needle,patch.needle||E'\n '||patch.addition);
 END LOOP;
END;$patch$;
COMMIT;
