-- Disposable extension of the MB-09 schema-shaped fixture. Catalog columns
-- and types, selected actual constraints; never a production migration.
ALTER TABLE public.maintenance_work_orders ADD COLUMN asset_id uuid;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS cargo_id uuid;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN canonical_product_id uuid;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN stock_movement_id uuid;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN fluid_name text NOT NULL;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN quantity_liters numeric NOT NULL;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN inventory_units_used numeric;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN inventory_unit text;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN unit_cost_snapshot numeric;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN total_cost numeric;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN cost_state text DEFAULT 'unavailable'::text NOT NULL;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN source_type text DEFAULT 'manual'::text NOT NULL;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN warehouse_code text;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN used_at timestamptz DEFAULT now() NOT NULL;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN validation_status text DEFAULT 'reported'::text NOT NULL;
ALTER TABLE public.maintenance_fluid_usage_records ADD COLUMN notes text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN waste_code text NOT NULL;
ALTER TABLE public.maintenance_waste_records ADD COLUMN waste_name text NOT NULL;
ALTER TABLE public.maintenance_waste_records ADD COLUMN classification text DEFAULT 'to_classify'::text NOT NULL;
ALTER TABLE public.maintenance_waste_records ADD COLUMN quantity numeric NOT NULL;
ALTER TABLE public.maintenance_waste_records ADD COLUMN unit text NOT NULL;
ALTER TABLE public.maintenance_waste_records ADD COLUMN container_code text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN storage_location text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN stored_at timestamptz;
ALTER TABLE public.maintenance_waste_records ADD COLUMN removed_at timestamptz;
ALTER TABLE public.maintenance_waste_records ADD COLUMN transporter_name text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN transporter_identifier text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN destination_name text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN transfer_document_ref text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN notes text;
ALTER TABLE public.maintenance_waste_records ADD COLUMN updated_by uuid;
ALTER TABLE public.work_order_evidence_files ADD COLUMN storage_bucket text DEFAULT 'maintenance-work-order-evidence'::text NOT NULL;
ALTER TABLE public.work_order_evidence_files ADD COLUMN storage_path text NOT NULL;
ALTER TABLE public.work_order_evidence_files ADD COLUMN file_name text NOT NULL;
ALTER TABLE public.work_order_evidence_files ADD COLUMN mime_type text NOT NULL;
ALTER TABLE public.work_order_evidence_files ADD COLUMN size_bytes bigint NOT NULL;
ALTER TABLE public.work_order_evidence_files ADD COLUMN notes text;
ALTER TABLE public.work_order_evidence_files ADD COLUMN captured_at timestamptz;
ALTER TABLE public.work_order_evidence_files ADD COLUMN evidence_tag text DEFAULT 'general'::text NOT NULL;

CREATE TABLE public.inventory_intelligence_position_v1(organization_id uuid,product_id uuid,product_name text,unit text,unit_cost numeric,warehouse_code text,family text);
ALTER TABLE public.work_order_evidence_files ADD UNIQUE(storage_bucket,storage_path);
ALTER TABLE public.work_order_evidence_files ADD CHECK(size_bytes>0 AND size_bytes<=12582912);
ALTER TABLE public.maintenance_fluid_usage_records ADD CHECK(quantity_liters>0);
ALTER TABLE public.maintenance_waste_records ADD CHECK(quantity>0);
-- Inject only terminal insert failures in test, to prove transaction rollback.
CREATE OR REPLACE FUNCTION public.mb10_fixture_event_fault() RETURNS trigger LANGUAGE plpgsql AS $fail$
BEGIN IF current_setting('mb10.event_fault',true)=NEW.event_type THEN RAISE EXCEPTION 'MB10_INJECTED_EVENT_FAILURE'; END IF; RETURN NEW; END;$fail$;
CREATE TRIGGER mb10_fixture_event_fault BEFORE INSERT ON public.work_order_events FOR EACH ROW EXECUTE FUNCTION public.mb10_fixture_event_fault();

-- Minimal catalog-shaped plan/runtime tables used by the real writer bodies.
CREATE TABLE public.maintenance_standard_job_plan_applications(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,organization_id uuid,plan_id uuid,work_order_id uuid,status text);
CREATE TABLE public.maintenance_standard_job_plans(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,organization_id uuid,status text);
CREATE TABLE public.maintenance_standard_job_plan_steps(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,organization_id uuid,plan_id uuid);
CREATE TABLE public.work_order_standard_plan_step_executions(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,organization_id uuid,work_order_id uuid,plan_application_id uuid,plan_step_id uuid,status text,observation text,completed_by uuid,completed_at timestamptz,UNIQUE(plan_application_id,plan_step_id));
CREATE TABLE public.asset_runtime_readings(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,organization_id uuid,canonical_asset_id uuid,meter_hours numeric,recorded_at timestamptz,source_type text,source_reference text,notes text,recorded_by uuid);
ALTER TABLE public.work_order_runtime_evidence ADD COLUMN unavailable_reason text, ADD COLUMN notes text, ADD COLUMN recorded_by uuid, ADD COLUMN recorded_at timestamptz, ADD COLUMN updated_at timestamptz;
ALTER TABLE public.work_order_runtime_evidence ADD UNIQUE(work_order_id);

-- Fixture ACL mirrors observed effective service-role SELECT/INSERT/UPDATE grants; no RLS parity claim.
GRANT SELECT,INSERT,UPDATE ON public.profiles TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.people TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_work_orders TO service_role;
GRANT SELECT ON public.work_order_close_delegations TO service_role;
GRANT SELECT ON public.work_order_close_technician_handoffs TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.work_order_evidence_files TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_fluid_usage_records TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_waste_records TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.work_order_events TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.work_order_standard_plan_step_executions TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.work_order_runtime_evidence TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.asset_runtime_readings TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_standard_job_plan_applications TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_standard_job_plans TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.maintenance_standard_job_plan_steps TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.role_matrix TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.inventory_intelligence_position_v1 TO service_role;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.work_order_closure_cost_snapshots,public.work_order_supervisor_reviews,public.work_order_final_cost_v1,public.work_order_standard_plan_execution_v1,public.user_roles,public.auth_profile_identity_links TO service_role;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
