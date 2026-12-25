-- Isolated preimage fixture: actual selected columns and mirror trigger contract.
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS external_cost numeric DEFAULT 0;
CREATE TABLE public.work_order_external_services(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,organization_id uuid NOT NULL,work_order_id uuid NOT NULL,provider_name text NOT NULL,service_description text NOT NULL,document_number text,service_date date NOT NULL DEFAULT CURRENT_DATE,amount numeric NOT NULL CHECK(amount>=0),status text NOT NULL DEFAULT 'approved' CHECK(status IN ('pending','approved','completed','cancelled')),notes text,created_by uuid,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT,INSERT,UPDATE ON public.work_order_external_services TO service_role;
CREATE OR REPLACE FUNCTION public.sync_work_order_external_cost()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  update public.maintenance_work_orders wo
  set external_cost = coalesce((
    select sum(s.amount)
    from public.work_order_external_services s
    where s.organization_id = wo.organization_id
      and s.work_order_id = wo.id
      and s.status in ('approved','completed')
  ), 0), updated_at = now()
  where wo.id = coalesce(new.work_order_id, old.work_order_id)
    and wo.organization_id = coalesce(new.organization_id, old.organization_id);
  return coalesce(new, old);
end;
$function$
;
CREATE TRIGGER trg_sync_work_order_external_cost AFTER INSERT OR UPDATE OR DELETE ON public.work_order_external_services FOR EACH ROW EXECUTE FUNCTION public.sync_work_order_external_cost();
-- Model only the external-cost choice, not a replacement for the production view.
CREATE VIEW public.mb11_external_cost_choice_fixture AS
SELECT w.organization_id,w.id,
 CASE WHEN count(s.id)>0 AND coalesce(w.external_cost,0)>0 THEN NULL WHEN count(s.id)>0 THEN coalesce(sum(s.amount),0) ELSE coalesce(w.external_cost,0) END AS effective,
 CASE WHEN count(s.id)>0 AND coalesce(w.external_cost,0)>0 THEN 'conflict' WHEN count(s.id)>0 THEN 'external_services' WHEN coalesce(w.external_cost,0)>0 THEN 'legacy_external' ELSE 'none' END AS basis
FROM public.maintenance_work_orders w LEFT JOIN public.work_order_external_services s ON s.organization_id=w.organization_id AND s.work_order_id=w.id AND s.status IN ('approved','completed') GROUP BY w.id,w.organization_id,w.external_cost;
GRANT SELECT ON public.mb11_external_cost_choice_fixture TO service_role;
