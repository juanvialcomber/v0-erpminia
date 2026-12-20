-- Participants are recorded separately from the accountable technician and labor costs.
alter table public.maintenance_work_orders
  add column support_people jsonb not null default '[]'::jsonb;

alter table public.maintenance_work_orders
  add constraint maintenance_work_orders_support_people_check check (
    case when jsonb_typeof(support_people) = 'array'
    then jsonb_array_length(support_people) <= 32
         and (assigned_person_id is null or not (
           support_people @> jsonb_build_array(jsonb_build_object('person_id', assigned_person_id::text))
         ))
    else false end
  );

comment on column public.maintenance_work_orders.support_people is
  'Ordered maintenance support roster. Canonical person IDs and names at registration; no assignment, labor time, cost or permissions.';
