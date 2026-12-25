-- MB14 REVIEW ONLY. Apply only after all direct and progressive callers have moved to guarded preview RPCs.
BEGIN;
DO $fence$
DECLARE item record; f oid;
BEGIN
 FOR item IN SELECT * FROM (VALUES ('public.add_standard_job_plan_step_v1(uuid,text,text,text,numeric)','7e0f72a065775f0c1836daa51c406d87'),('public.approve_standard_job_plan_v1(uuid)','c05fb76a6f09b8bbd75641ed32a7c3f4')) AS v(signature,expected_md5) LOOP
  f:=to_regprocedure(item.signature);
  IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM item.expected_md5 OR (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=f)<>'postgres'
  OR NOT has_function_privilege('service_role',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
  THEN RAISE EXCEPTION 'STANDARD_PLAN_LEGACY_PREIMAGE_CHANGED: %',item.signature; END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION '||item.signature||' FROM PUBLIC,anon,authenticated,service_role';
  IF has_function_privilege('service_role',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('authenticated',f,'EXECUTE')
  THEN RAISE EXCEPTION 'STANDARD_PLAN_LEGACY_PRIVILEGE_REMAINS: %',item.signature; END IF;
 END LOOP;
END;$fence$;
COMMIT;

