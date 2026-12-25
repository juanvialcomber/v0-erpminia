-- MB-11 test schema extension only; exact missing live fields, isolated fixture.
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS workshop_site text;
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS start_date timestamp without time zone;
CREATE TABLE IF NOT EXISTS public.cargos(id uuid PRIMARY KEY, name text NOT NULL);
GRANT SELECT,UPDATE ON public.cargos TO service_role;
CREATE UNIQUE INDEX IF NOT EXISTS maintenance_work_orders_one_running_timer_per_person_uidx ON public.maintenance_work_orders(organization_id,assigned_person_id) WHERE timer_status='running' AND assigned_person_id IS NOT NULL;
