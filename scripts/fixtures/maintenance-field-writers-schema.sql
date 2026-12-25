-- MB-11 disposable extension of MB-10 catalog-shaped fixture.
ALTER TABLE public.people ADD COLUMN full_name text NOT NULL DEFAULT 'Fixture person';
ALTER TABLE public.maintenance_work_orders ADD COLUMN start_date timestamp without time zone;
CREATE TABLE public.work_order_labor_entries(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,
 work_order_id uuid NOT NULL REFERENCES public.maintenance_work_orders(id) ON DELETE CASCADE,
 canonical_asset_id uuid NOT NULL,technician_id uuid,technician_name text,
 started_at timestamptz NOT NULL,ended_at timestamptz,
 hours numeric GENERATED ALWAYS AS (CASE WHEN ended_at IS NULL THEN NULL::numeric ELSE round(extract(epoch FROM (ended_at-started_at))/3600.0,2) END) STORED,
 hourly_cost numeric NOT NULL DEFAULT 0 CHECK(hourly_cost>=0),notes text,created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),CHECK(ended_at IS NULL OR ended_at>=started_at));
GRANT SELECT,INSERT,UPDATE ON public.work_order_labor_entries TO service_role;
