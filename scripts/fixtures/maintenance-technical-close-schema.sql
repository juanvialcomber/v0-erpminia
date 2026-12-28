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

create or replace view public.maintenance_cost_intelligence_base_v1
with (security_invoker=true)
as
with ranked_snapshots as (
  select s.*,
         row_number() over (
           partition by s.organization_id, s.work_order_id
           order by s.closure_sequence desc, s.closed_at desc, s.id desc
         ) as rn
  from public.work_order_closure_cost_snapshots s
)
select
  s.organization_id,
  s.work_order_id,
  wo.work_order_number,
  wo.work_type,
  nullif(trim(wo.root_cause), '') as root_cause,
  s.canonical_asset_id,
  a.asset_code,
  a.asset_name,
  a.asset_type,
  s.cost_center_id,
  cc.code as cost_center_code,
  cc.name as cost_center_name,
  s.closure_sequence,
  s.parts_cost,
  s.labor_cost,
  s.effective_external_cost as external_cost,
  s.total_cost,
  s.procurement_received_cost,
  s.procurement_currency,
  s.procurement_currency_count,
  s.closed_by,
  s.closed_at
from ranked_snapshots s
join public.maintenance_work_orders wo
  on wo.organization_id=s.organization_id and wo.id=s.work_order_id
left join public.maintenance_assets a
  on a.organization_id=s.organization_id and a.id=s.canonical_asset_id
left join public.cost_centers cc
  on cc.organization_id=s.organization_id and cc.id=s.cost_center_id
where s.rn=1;


create or replace view public.maintenance_reliability_base_v1
with (security_invoker=true)
as
with latest_snapshot as (
  select distinct on (s.work_order_id)
    s.organization_id,
    s.work_order_id,
    s.canonical_asset_id,
    s.cost_center_id,
    s.total_cost,
    s.closed_at,
    s.closure_sequence
  from public.work_order_closure_cost_snapshots s
  order by s.work_order_id, s.closure_sequence desc
)
select
  s.organization_id,
  s.work_order_id,
  wo.work_order_number,
  s.canonical_asset_id,
  a.asset_code,
  a.name as asset_name,
  a.asset_type,
  a.manufacturer,
  a.model,
  s.cost_center_id,
  wo.work_type,
  nullif(trim(wo.root_cause),'') as root_cause,
  lower(regexp_replace(coalesce(trim(wo.root_cause),''),'\s+',' ','g')) as root_cause_key,
  nullif(trim(wo.preventive_actions),'') as preventive_actions,
  coalesce(wo.actual_duration_hours,0)::numeric as actual_duration_hours,
  coalesce(wo.down_time_hours,0)::numeric as down_time_hours,
  coalesce(s.total_cost,0)::numeric as total_cost,
  s.closed_at,
  s.closure_sequence
from latest_snapshot s
join public.maintenance_work_orders wo on wo.id=s.work_order_id and wo.organization_id=s.organization_id
left join public.maintenance_canonical_assets_v1 a on a.id=s.canonical_asset_id and a.organization_id=s.organization_id
where wo.status='completed';


create or replace view public.maintenance_corrective_runtime_events_v1
with (security_invoker = true) as
with latest_closure as (
  select distinct on (s.organization_id, s.work_order_id)
    s.organization_id,
    s.work_order_id,
    s.canonical_asset_id,
    s.closed_at,
    s.total_cost,
    w.work_type,
    w.root_cause,
    w.actual_duration_hours,
    w.down_time_hours
  from public.work_order_closure_cost_snapshots s
  join public.maintenance_work_orders w
    on w.id = s.work_order_id
   and w.organization_id = s.organization_id
  where lower(trim(coalesce(w.work_type,''))) in ('correctivo','corrective','emergency','emergencia','failure','falla')
  order by s.organization_id, s.work_order_id, s.closure_sequence desc
), event_meter as (
  select
    c.*,
    r.id as meter_reading_id,
    r.meter_hours as meter_hours_at_or_before_close,
    r.recorded_at as meter_recorded_at
  from latest_closure c
  left join lateral (
    select ar.id, ar.meter_hours, ar.recorded_at
    from public.asset_runtime_readings ar
    where ar.organization_id = c.organization_id
      and ar.canonical_asset_id = c.canonical_asset_id
      and ar.recorded_at <= c.closed_at
    order by ar.recorded_at desc, ar.created_at desc
    limit 1
  ) r on true
), sequenced as (
  select
    e.*,
    lag(e.closed_at) over (partition by e.organization_id,e.canonical_asset_id order by e.closed_at,e.work_order_id) as previous_corrective_closed_at,
    lag(e.meter_hours_at_or_before_close) over (partition by e.organization_id,e.canonical_asset_id order by e.closed_at,e.work_order_id) as previous_corrective_meter_hours
  from event_meter e
)
select
  s.*,
  case when s.previous_corrective_closed_at is null then false else exists (
    select 1
    from public.asset_runtime_intervals_v1 i
    where i.organization_id = s.organization_id
      and i.canonical_asset_id = s.canonical_asset_id
      and i.recorded_at > s.previous_corrective_closed_at
      and i.recorded_at <= s.closed_at
      and i.reset_detected
  ) end as meter_reset_between_correctives,
  case
    when s.previous_corrective_closed_at is null then null::numeric
    when s.previous_corrective_meter_hours is null or s.meter_hours_at_or_before_close is null then null::numeric
    when exists (
      select 1 from public.asset_runtime_intervals_v1 i
      where i.organization_id = s.organization_id
        and i.canonical_asset_id = s.canonical_asset_id
        and i.recorded_at > s.previous_corrective_closed_at
        and i.recorded_at <= s.closed_at
        and i.reset_detected
    ) then null::numeric
    when s.meter_hours_at_or_before_close <= s.previous_corrective_meter_hours then null::numeric
    else s.meter_hours_at_or_before_close - s.previous_corrective_meter_hours
  end as operating_hours_between_correctives
from sequenced s;


create view public.fixture_cost_summary as select count(*) as n, sum(total_cost) as total from public.maintenance_cost_intelligence_base_v1;
create view public.fixture_reliability_summary as select count(*) as n, sum(total_cost) as total from public.maintenance_reliability_base_v1;
create view public.fixture_runtime_summary as select count(*) as n, sum(total_cost) as total from public.maintenance_corrective_runtime_events_v1;
