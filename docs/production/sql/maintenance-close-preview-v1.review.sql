-- MB-10 REVIEW ONLY. Not part of Supabase migration history.
-- Preview transport binds a request to the preceding immutable cost snapshot sequence.
-- Only install on a disposable database, after MB-09 review SQL.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_close_work_order_preview_v1(
 p_organization_id uuid,p_work_order_id uuid,p_request_id uuid,p_expected_previous_closure_sequence integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $preview$
DECLARE w public.maintenance_work_orders%ROWTYPE; v_sequence integer; v_actor uuid; v_decl public.work_order_events%ROWTYPE; v_signature jsonb; v_receipt jsonb;
BEGIN
 IF p_organization_id IS NULL OR p_work_order_id IS NULL OR p_request_id IS NULL
    OR p_expected_previous_closure_sequence IS NULL OR p_expected_previous_closure_sequence<0 THEN
   RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023';
 END IF;
 IF public.motil_atomic_close_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 SELECT * INTO w FROM public.maintenance_work_orders WHERE id=p_work_order_id AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 v_actor:=public.current_application_user_id();
 IF v_actor IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT coalesce(max(closure_sequence),0) INTO v_sequence FROM public.work_order_closure_cost_snapshots
 WHERE organization_id=w.organization_id AND work_order_id=w.id;
 -- Completed exact retries may return their existing event; other attempts are denied.
 IF w.status='completed' THEN
    IF v_sequence<>p_expected_previous_closure_sequence+1 THEN
      RAISE EXCEPTION 'CLOSE_CYCLE_CHANGED' USING ERRCODE='55000';
    END IF;
 ELSIF v_sequence<>p_expected_previous_closure_sequence THEN
    RAISE EXCEPTION 'CLOSE_CYCLE_CHANGED' USING ERRCODE='55000';
 END IF;
 IF w.status='in_progress' THEN
   SELECT * INTO v_decl FROM public.work_order_events WHERE organization_id=w.organization_id AND work_order_id=w.id AND event_type='fluid_closure_declared' ORDER BY event_at DESC,id DESC LIMIT 1;
   v_signature:=public.motil_fluid_signature_v2(w.organization_id,w.id);
   IF v_decl.id IS NOT NULL AND (v_decl.payload->>'declaration_version' IS DISTINCT FROM 'v2' OR v_decl.payload->'evidence_signature' IS DISTINCT FROM v_signature) THEN
     RAISE EXCEPTION 'CLOSE_FLUID_DECLARATION_STALE' USING ERRCODE='55000';
   END IF;
 END IF;
 v_receipt:=public.close_work_order_safely_v2(w.organization_id,w.id,p_request_id,NULL,NULL,NULL,false,false);
 IF (v_receipt->>'idempotent')::boolean=false THEN
   UPDATE public.work_order_events SET payload=payload||jsonb_build_object('closure_cycle_previous',p_expected_previous_closure_sequence,'fluid_evidence_signature',v_signature)
   WHERE organization_id=w.organization_id AND work_order_id=w.id AND id=(v_receipt->>'event_id')::bigint AND event_type='work_order_closed';
   IF NOT FOUND THEN RAISE EXCEPTION 'CLOSE_RECEIPT_UNCONFIRMED'; END IF;
 END IF;
 RETURN v_receipt;
END;$preview$;
REVOKE ALL ON FUNCTION public.motil_close_work_order_preview_v1(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_close_work_order_preview_v1(uuid,uuid,uuid,integer) TO service_role;
-- Deny the bypass of the attempt-sequence check after preview adapter cutover.
REVOKE EXECUTE ON FUNCTION public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- The real readiness contract must remain false until ALL closure-critical
-- writers, the database grants and RLS, and post-close correction lanes have
-- been qualified together. This cannot be enabled by Vercel env alone.
CREATE OR REPLACE FUNCTION public.motil_atomic_close_preview_ready_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION public.motil_atomic_close_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_atomic_close_preview_ready_v1() TO service_role;
COMMIT;
