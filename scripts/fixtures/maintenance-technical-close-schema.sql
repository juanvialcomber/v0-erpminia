-- Minimal disposable schema for the production preventive-close trigger.
create table public.preventive_maintenance_schedules (
 id uuid primary key, generated_work_order_id uuid, enabled boolean, frequency_hours numeric,
 last_executed_date date, last_executed_meter numeric, current_meter_snapshot numeric,
 next_due_meter numeric, updated_at timestamptz
);
alter table public.maintenance_work_orders add column work_order_number text;
create table public.maintenance_assets (id uuid primary key, organization_id uuid, asset_code text, asset_name text, asset_type text);
create table public.cost_centers (id uuid primary key, organization_id uuid, code text, name text);
