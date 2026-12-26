ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS support_people jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.people ADD COLUMN IF NOT EXISTS role_title text;
