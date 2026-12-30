-- Independent terrain evidence. Never updates asset_runtime_readings or the official planning workbook.
create table if not exists public.maintenance_terrain_readings (
  id uuid primary key,
  organization_id uuid not null,
  canonical_asset_id uuid not null references canonical.assets(id) on delete restrict,
  captured_by uuid not null,
  captured_at timestamptz not null,
  received_at timestamptz not null default now(),
  unit text not null check (unit in ('h','km','annual')),
  meter_value numeric(12,2) check (meter_value >= 0),
  condition text not null check (condition in ('normal','defective','replaced','inaccessible','not_applicable')),
  operational_state text not null check (operational_state in ('operative','observations','out_of_service','reserve')),
  notes text not null default '' check (length(notes) <= 1000),
  reference_value numeric(14,2),
  reference_at timestamptz,
  review_flags text[] not null default '{}',
  review_state text not null default 'pending' check (review_state in ('pending','validated','rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text check (length(review_note) between 3 and 1000),
  check ((unit = 'annual') = (condition = 'not_applicable')),
  check ((unit <> 'annual' and condition in ('normal','replaced')) = (meter_value is not null)),
  check ((condition in ('normal','not_applicable') and operational_state = 'operative') or length(trim(notes)) > 0),
  check ((review_state = 'pending' and reviewed_by is null and reviewed_at is null and review_note is null)
    or (review_state <> 'pending' and reviewed_by is not null and reviewed_by <> captured_by and reviewed_at is not null and review_note is not null))
);
create index if not exists maintenance_terrain_readings_review_idx
  on public.maintenance_terrain_readings(organization_id,review_state,received_at desc);
create index if not exists maintenance_terrain_readings_actor_idx
  on public.maintenance_terrain_readings(organization_id,captured_by,received_at desc);
alter table public.maintenance_terrain_readings enable row level security;
revoke all on public.maintenance_terrain_readings from public, anon, authenticated;
grant select,insert,update on public.maintenance_terrain_readings to service_role;
-- Ensure even a service-side programming error cannot attach an observation to an asset of another tenant.
create or replace function public.maintenance_terrain_reading_scope_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from canonical.assets a where a.id=new.canonical_asset_id and a.organization_id=new.organization_id) then
    raise exception 'TERRAIN_ASSET_SCOPE' using errcode='23514';
  end if;
  if tg_op='UPDATE' then
    if old.review_state <> 'pending'
       or (to_jsonb(new) - array['review_state','reviewed_by','reviewed_at','review_note'])
          is distinct from (to_jsonb(old) - array['review_state','reviewed_by','reviewed_at','review_note']) then
      raise exception 'IMMUTABLE_TERRAIN_EVIDENCE' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.maintenance_terrain_reading_scope_v1() from public, anon, authenticated;
drop trigger if exists maintenance_terrain_reading_scope on public.maintenance_terrain_readings;
create trigger maintenance_terrain_reading_scope before insert or update on public.maintenance_terrain_readings
  for each row execute function public.maintenance_terrain_reading_scope_v1();
