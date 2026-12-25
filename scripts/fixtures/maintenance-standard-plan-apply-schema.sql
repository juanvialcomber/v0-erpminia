DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role; END IF; END $$;
CREATE TABLE public.maintenance_work_orders(id uuid PRIMARY KEY,organization_id uuid NOT NULL,canonical_asset_id uuid,status text,created_by uuid,assigned_person_id uuid,workshop_site text);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,organization_id uuid,status text,role text,cargo_id uuid);
CREATE TABLE public.cargos(id uuid PRIMARY KEY,name text);
CREATE TABLE public.people(id uuid PRIMARY KEY,organization_id uuid,employment_status text,profile_id uuid);
CREATE TABLE public.auth_profile_identity_links(auth_user_id uuid,profile_id uuid);
CREATE TABLE public.role_matrix(cargo_id uuid,module_key text,access_level text);
CREATE FUNCTION public.current_application_user_id() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('fixture.actor',true),'')::uuid $$;
CREATE TABLE public.maintenance_standard_job_plans(id uuid PRIMARY KEY,organization_id uuid NOT NULL,plan_code text NOT NULL,canonical_asset_id uuid,status text NOT NULL);
CREATE TABLE public.maintenance_standard_job_plan_applications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,plan_id uuid NOT NULL REFERENCES maintenance_standard_job_plans(id),work_order_id uuid REFERENCES maintenance_work_orders(id),status text NOT NULL,applied_by uuid,applied_at timestamptz NOT NULL);
CREATE UNIQUE INDEX active_wo ON public.maintenance_standard_job_plan_applications(work_order_id) WHERE work_order_id IS NOT NULL AND status='active';
CREATE TABLE public.maintenance_standard_job_plan_materials(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,plan_id uuid NOT NULL REFERENCES maintenance_standard_job_plans(id),canonical_product_id uuid NOT NULL,quantity_required numeric NOT NULL,notes text,UNIQUE(plan_id,canonical_product_id));
CREATE TABLE public.canonical_inventory_current(id uuid PRIMARY KEY,organization_id uuid,quantity numeric,snapshot_date date,validation_status text);
CREATE TABLE public.work_order_material_requirements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,work_order_id uuid NOT NULL REFERENCES maintenance_work_orders(id),canonical_asset_id uuid,canonical_product_id uuid NOT NULL,quantity_required numeric NOT NULL,quantity_available numeric NOT NULL,quantity_shortage numeric,status text NOT NULL,notes text,created_by uuid,UNIQUE(work_order_id,canonical_product_id));
CREATE TABLE public.fixture_closure_receipts(work_order_id uuid PRIMARY KEY,payload jsonb);
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1(p_org uuid,p_ot uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $lock$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; people_ids uuid[];
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT * INTO p FROM public.profiles WHERE id=a AND organization_id=p_org AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF lower(coalesce(w.status,'')) NOT IN ('open','assigned','pending','planned','in_progress','paused') THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 SELECT array_agg(q.id) INTO people_ids FROM (SELECT pe.id FROM public.people pe
 WHERE pe.organization_id=p_org AND pe.employment_status='active' AND (pe.profile_id=a OR pe.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 IF NOT (coalesce(cardinality(people_ids)=1 AND people_ids[1]=w.assigned_person_id,false)
    OR (p.role IS DISTINCT FROM 'tecnico' AND (p.role IN ('admin','superadmin','super_admin') OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')))) THEN
   RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501';
 END IF;
 RETURN a;
END;$lock$;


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


