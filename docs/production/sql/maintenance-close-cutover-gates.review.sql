-- REVIEW ONLY. Never apply to production until every app caller is switched,
-- policy/role parity and administrative import/supervisor workflows are tested.
-- The existing SECURITY DEFINER owner is the trusted internal finalizer.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_gate_terminal_work_order_transition_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $gate$
DECLARE trusted_owner name;
BEGIN
 IF lower(coalesce(NEW.status,'')) IN ('completed','closed') THEN
   IF TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
   SELECT pg_get_userbyid(p.proowner) INTO trusted_owner FROM pg_proc p
   WHERE p.oid=to_regprocedure('public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean)');
   IF trusted_owner IS NULL OR current_user IS DISTINCT FROM trusted_owner THEN
     RAISE EXCEPTION 'CLOSE_ATOMIC_RPC_REQUIRED' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END;$gate$;
CREATE TRIGGER motil_gate_terminal_work_order_transition_v1 BEFORE INSERT OR UPDATE OF status ON public.maintenance_work_orders
FOR EACH ROW EXECUTE FUNCTION public.motil_gate_terminal_work_order_transition_v1();
REVOKE EXECUTE ON FUNCTION public.close_work_order_safely(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
