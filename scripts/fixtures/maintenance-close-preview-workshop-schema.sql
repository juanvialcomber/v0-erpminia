-- Isolated fixture extension; shared workshop/field columns.
CREATE TABLE IF NOT EXISTS public.cargos(id uuid PRIMARY KEY,name text NOT NULL);
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS workshop_site text;
GRANT SELECT,UPDATE ON public.cargos TO service_role;
