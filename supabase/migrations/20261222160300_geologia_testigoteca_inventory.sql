-- Physical inventory only; source reports do not create boxes or movements.
create table public.production_geology_core_boxes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  drill_hole_id uuid not null references public.production_drill_holes(id),
  box_code text not null check (box_code ~ '^[A-Z0-9][A-Z0-9._/-]{0,47}$'),
  box_number integer not null check (box_number between 1 and 100000),
  from_m numeric not null check (from_m between 0 and 100000 and scale(from_m) <= 3),
  to_m numeric not null check (to_m > from_m and to_m <= 100000 and scale(to_m) <= 3),
  storage_location text not null check (length(trim(storage_location)) between 2 and 140),
  received_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  unique (organization_id,box_code),
  unique (organization_id,drill_hole_id,box_number)
);
create table public.production_geology_core_box_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  box_id uuid not null references public.production_geology_core_boxes(id),
  version integer not null check (version >= 1),
  event_type text not null check (event_type in ('received','relocated')),
  previous_location text,
  storage_location text not null,
  reason text not null check(length(trim(reason)) between 3 and 300),
  actor_id uuid not null,
  recorded_at timestamptz not null default now(),
  unique (organization_id,box_id,version)
);
alter table public.production_geology_core_boxes enable row level security;
alter table public.production_geology_core_box_events enable row level security;
revoke all on public.production_geology_core_boxes,public.production_geology_core_box_events from public,anon,authenticated,service_role;
grant select on public.production_geology_core_boxes,public.production_geology_core_box_events to service_role;

create function public.geology_receive_core_box_v1(
  p_organization_id uuid,p_actor_id uuid,p_hole_id uuid,p_code text,p_number integer,
  p_from numeric,p_to numeric,p_location text,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
  v_depth numeric;
  v_box public.production_geology_core_boxes%rowtype;
begin
  if p_actor_id is null or not exists(select 1 from public.profiles p where p.id=p_actor_id and p.organization_id=p_organization_id and p.status='active') then
    raise exception 'No autorizado para esta organización.' using errcode='42501';
  end if;
  -- Serialize receipt of different box numbers on the same hole.
  select drilled_depth_m into v_depth from public.production_drill_holes
   where id=p_hole_id and organization_id=p_organization_id for update;
  if not found then raise exception 'Sondaje no encontrado.' using errcode='P0002'; end if;
  if p_from is null or p_to is null or p_from <0 or p_from >= p_to or p_to>100000 or (v_depth > 0 and p_to>v_depth) then
    raise exception 'El intervalo es inválido o supera la profundidad perforada registrada.' using errcode='22023';
  end if;
  if exists(select 1 from public.production_geology_core_boxes b where b.organization_id=p_organization_id
      and b.drill_hole_id=p_hole_id and b.from_m<p_to and p_from<b.to_m) then
    raise exception 'Ya hay una caja registrada en parte de este intervalo.' using errcode='23505';
  end if;
  insert into public.production_geology_core_boxes(organization_id,drill_hole_id,box_code,box_number,from_m,to_m,storage_location)
    values(p_organization_id,p_hole_id,upper(btrim(p_code)),p_number,p_from,p_to,btrim(p_location)) returning * into v_box;
  insert into public.production_geology_core_box_events(organization_id,box_id,version,event_type,storage_location,reason,actor_id)
    values(p_organization_id,v_box.id,1,'received',v_box.storage_location,btrim(p_reason),p_actor_id);
  return to_jsonb(v_box);
end
$fn$;

create function public.geology_relocate_core_box_v1(
 p_organization_id uuid,p_actor_id uuid,p_box_id uuid,p_expected_version integer,p_location text,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 v_box public.production_geology_core_boxes%rowtype;
 v_previous text;
begin
  if p_actor_id is null or not exists(select 1 from public.profiles p where p.id=p_actor_id and p.organization_id=p_organization_id and p.status='active') then
    raise exception 'No autorizado para esta organización.' using errcode='42501';
  end if;
  select * into v_box from public.production_geology_core_boxes where id=p_box_id and organization_id=p_organization_id for update;
  if not found then raise exception 'Caja no encontrada.' using errcode='P0002'; end if;
  if v_box.version is distinct from p_expected_version then
    raise exception 'La caja cambió. Actualiza la ficha y vuelve a confirmar el traslado.' using errcode='55000';
  end if;
  v_previous:=v_box.storage_location;
  if v_previous=btrim(p_location) then raise exception 'La nueva ubicación debe ser distinta.' using errcode='22023'; end if;
  update public.production_geology_core_boxes set storage_location=btrim(p_location),version=version+1
    where id=p_box_id and organization_id=p_organization_id returning * into v_box;
  insert into public.production_geology_core_box_events(organization_id,box_id,version,event_type,previous_location,storage_location,reason,actor_id)
    values(p_organization_id,v_box.id,v_box.version,'relocated',v_previous,v_box.storage_location,btrim(p_reason),p_actor_id);
  return to_jsonb(v_box);
end
$fn$;
revoke all on function public.geology_receive_core_box_v1(uuid,uuid,uuid,text,integer,numeric,numeric,text,text) from public,anon,authenticated;
revoke all on function public.geology_relocate_core_box_v1(uuid,uuid,uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.geology_receive_core_box_v1(uuid,uuid,uuid,text,integer,numeric,numeric,text,text) to service_role;
grant execute on function public.geology_relocate_core_box_v1(uuid,uuid,uuid,integer,text,text) to service_role;

-- Keep the original image in CoreVision; a tenant/hole mismatch cannot be linked.
alter table public.production_geology_core_boxes
  add constraint geology_box_tenant_hole_id unique (organization_id,drill_hole_id,id);
alter table public.production_geology_core_images
  add column core_box_id uuid,
  add column box_photo_kind text,
  add column box_photo_sha256 text,
  add constraint geology_image_same_box_hole foreign key (organization_id,drill_hole_id,core_box_id)
    references public.production_geology_core_boxes(organization_id,drill_hole_id,id),
  add constraint geology_image_box_evidence check (
    (core_box_id is null and box_photo_kind is null and box_photo_sha256 is null)
    or (core_box_id is not null and drill_hole_id is not null
        and box_photo_kind is not null and box_photo_kind in ('general','label','detail')
        and box_photo_sha256 is not null and box_photo_sha256 ~ '^[a-f0-9]{64}$')
  );
create unique index geology_box_image_digest_idx
  on public.production_geology_core_images(organization_id,core_box_id,box_photo_sha256)
  where core_box_id is not null;
create index geology_box_image_recent_idx
  on public.production_geology_core_images(organization_id,core_box_id,created_at desc)
  where core_box_id is not null;
