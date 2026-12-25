-- Disposable preimage fixture, never a production migration.
DO $roles$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $roles$;

CREATE TABLE public.mb08_migration_fixture (id uuid PRIMARY KEY, work_type text, scheduled_date date, root_cause text, preventive_actions text);

CREATE FUNCTION public.close_work_order_safely(p_work_order_id uuid) RETURNS boolean LANGUAGE plpgsql AS $fixture$
DECLARE v_wo public.mb08_migration_fixture%ROWTYPE;
BEGIN
 select * into v_wo from public.mb08_migration_fixture where id=p_work_order_id;
 if not found then raise exception 'missing'; end if;
 if lower(coalesce(v_wo.work_type, '')) <> 'general' and coalesce(trim(v_wo.root_cause), '') = '' then raise exception 'root_required'; end if;
 if lower(coalesce(v_wo.work_type, '')) <> 'general' and coalesce(trim(v_wo.preventive_actions), '') = '' then raise exception 'action_required'; end if;
 return true;
END;$fixture$;

CREATE VIEW public.work_order_close_readiness_v2 AS SELECT wo.id,
 lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.root_cause), ''::text) = ''::text AS missing_root_cause,
 lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.preventive_actions), ''::text) = ''::text AS missing_preventive_actions,
 CASE WHEN lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.root_cause), ''::text) = ''::text THEN 'record_root_cause'
 WHEN lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.preventive_actions), ''::text) = ''::text THEN 'record_preventive_actions' ELSE 'close' END AS next_action,
 (lower(COALESCE(wo.work_type, ''::text)) = 'general'::text OR COALESCE(TRIM(BOTH FROM wo.root_cause), ''::text) <> ''::text)
 AND (lower(COALESCE(wo.work_type, ''::text)) = 'general'::text OR COALESCE(TRIM(BOTH FROM wo.preventive_actions), ''::text) <> ''::text) AS ready_to_close
 FROM public.mb08_migration_fixture wo LEFT JOIN public.mb08_migration_fixture other ON false;

INSERT INTO public.mb08_migration_fixture VALUES ('00000000-0000-4000-8000-000000000001','preventive','2026-12-25',NULL,NULL),('00000000-0000-4000-8000-000000000002','preventivo',NULL,NULL,NULL),('00000000-0000-4000-8000-000000000003','corrective','2026-12-25',NULL,NULL),('00000000-0000-4000-8000-000000000004','inspection','2026-12-25',NULL,NULL),('00000000-0000-4000-8000-000000000005','general',NULL,NULL,NULL);
