-- REVIEW ONLY: exact legacy revocation fence after approved release, complete caller/DB audit and isolated parity.
BEGIN;
DO $f$
DECLARE r record; f oid; actual_acl text;
BEGIN
 IF public.motil_preventive_generation_preview_ready_v1() IS DISTINCT FROM true OR public.motil_standard_plan_apply_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'PREVENTIVE_CUTOVER_NOT_READY'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('public.create_work_order_from_schedule(uuid,uuid)','3b7b9a16bcc9ffa21db6bede0955625e'),
 ('public.plan_due_hour_preventive_work_order_v1(uuid)','183c0dcd8e208359b40ba23eb61af51f'),
 ('public.propose_standard_job_plan_from_schedule_v1(uuid)','2dd15a1054b996fe1fbfa0dc3fdc2c07')) x(signature,fingerprint)
 LOOP
  f:=to_regprocedure(r.signature);
  IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM r.fingerprint OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=f) IS DISTINCT FROM 'postgres' THEN RAISE EXCEPTION 'PREVENTIVE_LEGACY_SCHEMA_DRIFT';END IF;
  SELECT proacl::text INTO actual_acl FROM pg_proc WHERE oid=f;
  IF actual_acl IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}' THEN RAISE EXCEPTION 'PREVENTIVE_LEGACY_ACL_DRIFT';END IF;
 END LOOP;
END;$f$;
REVOKE EXECUTE ON FUNCTION public.create_work_order_from_schedule(uuid,uuid),public.plan_due_hour_preventive_work_order_v1(uuid),public.propose_standard_job_plan_from_schedule_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
