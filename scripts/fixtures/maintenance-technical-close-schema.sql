-- Minimal disposable schema for the production preventive-close trigger.
create table public.preventive_maintenance_schedules (
 id uuid primary key, generated_work_order_id uuid, enabled boolean, frequency_hours numeric,
 last_executed_date date, last_executed_meter numeric, current_meter_snapshot numeric,
 next_due_meter numeric, updated_at timestamptz
);
alter table public.maintenance_work_orders add column work_order_number text;
create table public.maintenance_assets (id uuid primary key, organization_id uuid, asset_code text, asset_name text, asset_type text);
create table public.cost_centers (id uuid primary key, organization_id uuid, code text, name text);
alter table public.maintenance_work_orders add column down_time_hours numeric;
create table public.maintenance_canonical_assets_v1 (id uuid, organization_id uuid, asset_code text, name text, asset_type text, manufacturer text, model text);
create table public.asset_runtime_intervals_v1 (organization_id uuid, canonical_asset_id uuid, recorded_at timestamptz, reset_detected boolean);
alter table public.asset_runtime_readings add column created_at timestamptz;
