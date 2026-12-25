-- MB-11 disposable extension; no production migration.
ALTER TABLE public.maintenance_work_orders ADD COLUMN workshop_site text;
CREATE TABLE public.cargos(id uuid PRIMARY KEY,name text);
GRANT SELECT ON public.cargos TO service_role;
ALTER TABLE public.maintenance_waste_records ADD CHECK (classification IN ('hazardous','non_hazardous','to_classify'));
ALTER TABLE public.maintenance_waste_records ADD CHECK (status IN ('generated','stored','removed','closed'));
ALTER TABLE public.maintenance_waste_records ADD CHECK (unit IN ('L','kg','unit'));

