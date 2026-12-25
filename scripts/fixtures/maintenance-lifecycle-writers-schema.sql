-- MB13 isolated schema extension; live fields used by generic lifecycle writer.
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT 'Fixture OT';
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS priority text;
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS assigned_to_name text;
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS meter_reading numeric;
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS meter_unit text;
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS meter_exit_reading numeric;
CREATE TABLE public.cost_centers(id uuid PRIMARY KEY,organization_id uuid NOT NULL,status text);
CREATE TABLE public.procurement_operational_orders(id uuid PRIMARY KEY,organization_id uuid NOT NULL,work_order_id uuid,status text);
GRANT SELECT,UPDATE ON public.cost_centers,public.procurement_operational_orders TO service_role;
CREATE OR REPLACE FUNCTION public.fixture_lifecycle_expected(p_ot uuid) RETURNS jsonb LANGUAGE sql STABLE AS $test$
 SELECT jsonb_build_object('status',status,'updated_at',updated_at,'start_date',start_date,'assigned_person_id',assigned_person_id,
  'canonical_asset_id',canonical_asset_id,'meter_reading',meter_reading,'meter_exit_reading',meter_exit_reading,'meter_unit',meter_unit,
  'timer_status',timer_status,'timer_start_time',timer_start_time,'actual_duration_hours',actual_duration_hours,'support_people',support_people)
 FROM public.maintenance_work_orders WHERE id=p_ot $test$;

-- Fixture-only induced audit failure to verify the entire PATCH rolls back.
CREATE OR REPLACE FUNCTION public.fixture_fail_lifecycle_audit() RETURNS trigger LANGUAGE plpgsql AS $test$
BEGIN
 IF current_setting('mb13.fail_audit',true)='on' AND NEW.event_type='work_order_updated' THEN
  RAISE EXCEPTION 'fixture audit insert failed' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;$test$;
CREATE TRIGGER fixture_fail_lifecycle_audit BEFORE INSERT ON public.work_order_events FOR EACH ROW EXECUTE FUNCTION public.fixture_fail_lifecycle_audit();

-- Minimal schema-shaped receipt relationships required by cancellation guard.
CREATE TABLE IF NOT EXISTS public.procurement_operational_receipts(id uuid PRIMARY KEY,organization_id uuid,order_id uuid);
CREATE TABLE IF NOT EXISTS public.procurement_operational_receipt_lines(id uuid PRIMARY KEY,organization_id uuid,receipt_id uuid,quantity_accepted numeric);
CREATE SCHEMA IF NOT EXISTS canonical;
CREATE TABLE IF NOT EXISTS canonical.procurement_requests(id uuid PRIMARY KEY,organization_id uuid,work_order_id uuid);
CREATE TABLE IF NOT EXISTS canonical.procurement_request_lines(id uuid PRIMARY KEY,organization_id uuid,request_id uuid);
CREATE TABLE IF NOT EXISTS canonical.purchase_orders(id uuid PRIMARY KEY,organization_id uuid,procurement_request_id uuid);
CREATE TABLE IF NOT EXISTS canonical.purchase_order_lines(id bigint PRIMARY KEY,organization_id uuid,purchase_order_id uuid,procurement_request_line_id uuid);
CREATE TABLE IF NOT EXISTS canonical.goods_receipts(id uuid PRIMARY KEY,organization_id uuid,purchase_order_id uuid);
CREATE TABLE IF NOT EXISTS canonical.goods_receipt_lines(id uuid PRIMARY KEY,organization_id uuid,receipt_id uuid,purchase_order_line_id bigint,quantity_accepted numeric);
GRANT USAGE ON SCHEMA canonical TO service_role;
GRANT SELECT ON public.procurement_operational_receipts,public.procurement_operational_receipt_lines,canonical.procurement_requests,canonical.procurement_request_lines,canonical.purchase_orders,canonical.purchase_order_lines,canonical.goods_receipts,canonical.goods_receipt_lines TO service_role;
