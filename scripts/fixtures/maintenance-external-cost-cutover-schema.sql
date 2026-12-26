-- Native disposable schema. Models the actual source columns/contract, not full production RLS.
DO $$ BEGIN IF current_database()<>'motil_mb12_external_fixture' THEN RAISE EXCEPTION 'REVIEW ONLY'; END IF; END $$;
CREATE SCHEMA canonical;
CREATE SCHEMA intelligence;
DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='motil_external_cost_writer') THEN CREATE ROLE motil_external_cost_writer NOLOGIN NOBYPASSRLS; END IF; END $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,organization_id uuid,role text,status text,cargo_id uuid);
CREATE TABLE public.cargos(id uuid PRIMARY KEY,name text NOT NULL);
CREATE TABLE public.people(id uuid PRIMARY KEY,organization_id uuid,profile_id uuid,employment_status text);
CREATE TABLE public.role_matrix(cargo_id uuid,module_key text,access_level text);
CREATE TABLE public.auth_profile_identity_links(auth_user_id uuid,profile_id uuid);
CREATE TABLE public.maintenance_work_orders(id uuid PRIMARY KEY,organization_id uuid NOT NULL,created_by uuid,assigned_person_id uuid,canonical_asset_id uuid,cost_center_id uuid,workshop_site text,status text,external_cost numeric default 0,closed_at timestamptz,updated_at timestamptz default now());
CREATE TABLE public.work_order_external_services(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid not null,work_order_id uuid not null,provider_name text,service_description text,document_number text,service_date date default current_date,amount numeric check(amount>=0),status text default 'approved' check(status in ('pending','approved','completed','cancelled')),notes text,created_by uuid,created_at timestamptz default now(),updated_at timestamptz default now());
CREATE TABLE public.work_order_events(id bigserial PRIMARY KEY,organization_id uuid,work_order_id uuid,canonical_asset_id uuid,event_type text,actor_id uuid,source_table text,source_record_id text,summary text,payload jsonb);
CREATE TABLE public.work_order_closure_cost_snapshots(organization_id uuid,work_order_id uuid,closure_sequence integer,parts_cost numeric,labor_cost numeric,effective_external_cost numeric,total_cost numeric, UNIQUE(organization_id,work_order_id,closure_sequence));
CREATE TABLE public.cost_centers(id uuid,organization_id uuid,code text,budget_annual numeric,budget_used numeric);
CREATE TABLE canonical.cost_centers(id uuid,organization_id uuid,cost_center_code text,name text,full_path text,parent_code text,center_type text,is_active boolean);
CREATE TABLE intelligence.cost_center_actual_costs(organization_id uuid,cost_center_code text,total_cost numeric,transaction_date date);
CREATE TABLE intelligence.cost_center_purchase_orders(organization_id uuid,cost_center_code text,purchase_order_id uuid,committed_amount numeric,order_date date);
CREATE FUNCTION public.current_application_user_id() RETURNS uuid LANGUAGE sql SET search_path=pg_catalog AS $$SELECT nullif(current_setting('mb09.actor',true),'')::uuid$$;
CREATE FUNCTION public.sync_work_order_external_cost() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE public.maintenance_work_orders wo SET external_cost=coalesce((SELECT sum(amount) FROM public.work_order_external_services s WHERE s.organization_id=wo.organization_id AND s.work_order_id=wo.id AND s.status IN ('approved','completed')),0) WHERE wo.id=coalesce(NEW.work_order_id,OLD.work_order_id) AND wo.organization_id=coalesce(NEW.organization_id,OLD.organization_id); RETURN coalesce(NEW,OLD); END $$;
CREATE TRIGGER trg_sync_work_order_external_cost AFTER INSERT OR UPDATE OR DELETE ON public.work_order_external_services FOR EACH ROW EXECUTE FUNCTION public.sync_work_order_external_cost();
-- Exact conflict formula from deployed final-cost view, other independent components fixed at fixture zero.
CREATE VIEW public.work_order_final_cost_v1 WITH(security_invoker=true) AS SELECT w.organization_id,w.id AS work_order_id,w.status,w.canonical_asset_id,0::numeric AS parts_cost,0::numeric AS labor_cost,CASE WHEN x.n>0 AND w.external_cost>0 THEN NULL::numeric WHEN x.n>0 THEN x.total ELSE coalesce(w.external_cost,0) END AS effective_external_cost,CASE WHEN x.n>0 AND w.external_cost>0 THEN NULL::numeric WHEN x.n>0 THEN x.total ELSE coalesce(w.external_cost,0) END AS total_cost,0::integer AS pending_parts,0::integer AS open_labor_entries,(x.n>0 AND w.external_cost>0) AS external_cost_conflict FROM public.maintenance_work_orders w LEFT JOIN LATERAL(SELECT count(*) FILTER(WHERE status IN ('approved','completed')) n,coalesce(sum(amount) FILTER(WHERE status IN ('approved','completed')),0) total FROM public.work_order_external_services s WHERE s.organization_id=w.organization_id AND s.work_order_id=w.id)x ON true;
CREATE VIEW public.work_order_cost_summary WITH(security_invoker=true) AS SELECT id AS work_order_id,organization_id,canonical_asset_id,0::numeric AS parts_cost,0::numeric AS labor_cost,external_cost,external_cost AS total_cost FROM public.maintenance_work_orders;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
GRANT INSERT,UPDATE,DELETE,TRUNCATE ON public.work_order_external_services TO service_role;
GRANT UPDATE ON public.maintenance_work_orders TO service_role;
-- FOR SHARE on profiles/people requires UPDATE privilege on one column, not broad table UPDATE.
GRANT UPDATE(id) ON public.profiles,public.people TO service_role;
-- Seed genuine legacy and immutable old closure receipts BEFORE cutover.
INSERT INTO public.profiles VALUES ('00000000-0000-0000-0000-000000005002','00000000-0000-0000-0000-000000005001','admin','active',null);
INSERT INTO public.cargos VALUES ('00000000-0000-0000-0000-000000005006','Jefe de Taller Mina Don Jaime');
INSERT INTO public.profiles VALUES ('00000000-0000-0000-0000-000000005007','00000000-0000-0000-0000-000000005001','jefe_taller','active','00000000-0000-0000-0000-000000005006');
INSERT INTO public.people VALUES ('00000000-0000-0000-0000-000000005008','00000000-0000-0000-0000-000000005001','00000000-0000-0000-0000-000000005007','active');
INSERT INTO public.role_matrix VALUES ('00000000-0000-0000-0000-000000005006','mant_operaciones','ED');
INSERT INTO public.cost_centers VALUES ('00000000-0000-0000-0000-000000005003','00000000-0000-0000-0000-000000005001','M1',1000,0),('00000000-0000-0000-0000-000000005004','00000000-0000-0000-0000-000000005001','M2',1000,0);
INSERT INTO canonical.cost_centers SELECT id,organization_id,code,code,code,NULL,'ops',true FROM public.cost_centers;
INSERT INTO public.maintenance_work_orders(id,organization_id,created_by,cost_center_id,status,external_cost)
SELECT ('00000000-0000-0000-0000-0000000050'||lpad(i::text,2,'0'))::uuid,'00000000-0000-0000-0000-000000005001','00000000-0000-0000-0000-000000005002',CASE WHEN i=14 THEN '00000000-0000-0000-0000-000000005004'::uuid ELSE '00000000-0000-0000-0000-000000005003'::uuid END,CASE WHEN i IN (13,14) THEN 'completed' ELSE 'in_progress' END,CASE WHEN i=11 THEN 300 ELSE 0 END FROM generate_series(11,15) i;
UPDATE public.maintenance_work_orders SET workshop_site='San Pedro' WHERE id='00000000-0000-0000-0000-000000005011';
UPDATE public.maintenance_work_orders SET workshop_site='Don Jaime' WHERE id='00000000-0000-0000-0000-000000005012';
INSERT INTO public.work_order_closure_cost_snapshots VALUES ('00000000-0000-0000-0000-000000005001','00000000-0000-0000-0000-000000005013',1,2,3,10,15),('00000000-0000-0000-0000-000000005001','00000000-0000-0000-0000-000000005013',2,4,5,20,29);

