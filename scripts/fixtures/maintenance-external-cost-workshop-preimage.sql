-- Exact single-tuple preimage patch from MB11 workshop scope review. No other functions exist in this focused fixture.
DO $patch$
DECLARE def text; needle text:=$old$IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;$old$; addition text:=$extra$PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);$extra$;
BEGIN
 SELECT pg_get_functiondef(to_regprocedure('public.motil_lock_execution_writer_v1(uuid,uuid)')) INTO def;
 IF def IS NULL OR length(def)-length(replace(def,needle,''))<>length(needle) THEN RAISE EXCEPTION 'UNEXPECTED_SCOPE_PREIMAGE: motil_lock_execution_writer_v1'; END IF;
 EXECUTE replace(def,needle,needle||E'\n '||addition);
END;$patch$;
