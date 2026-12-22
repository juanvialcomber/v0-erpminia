-- Per-order technician handoff for the final residue/closure steps only.
create table public.work_order_close_technician_handoffs (
  work_order_id uuid primary key references public.maintenance_work_orders(id),
  organization_id uuid not null,
  technician_profile_id uuid not null references public.profiles(id),
  authorized_by_profile_id uuid not null references public.profiles(id),
  authorized_at timestamptz not null default now(),
  expires_at timestamptz not null,
  reason text not null check (length(trim(reason)) between 5 and 500),
  check (technician_profile_id <> authorized_by_profile_id),
  check (expires_at > authorized_at and expires_at <= authorized_at + interval '7 days')
);
alter table public.work_order_close_technician_handoffs enable row level security;
revoke all on table public.work_order_close_technician_handoffs from public, anon, authenticated, service_role;
grant select on table public.work_order_close_technician_handoffs to service_role;
