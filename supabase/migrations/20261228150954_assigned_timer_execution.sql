-- Assigned mechanics may operate their own timer without the isolated-close preview.
-- The parent row remains locked across assignment validation and the existing
-- transactional timer writer, preventing reassignment or closure races.
create or replace function public.motil_assigned_timer_action_v1(
  p_organization_id uuid, p_work_order_id uuid, p_action text,
  p_actor_id uuid, p_actor_name text, p_notes text
) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  w public.maintenance_work_orders%rowtype;
  a uuid;
  ids uuid[];
  note text;
  t timestamptz;
  total integer;
begin
  if p_action not in ('play','pause','resume','terminate') or p_action is null then
    raise exception 'Invalid timer action' using errcode='22023';
  end if;
  select * into w from public.maintenance_work_orders
    where organization_id=p_organization_id and id=p_work_order_id for update;
  if not found then raise exception 'Work order not found' using errcode='P0002'; end if;
  a:=public.current_application_user_id();
  if a is null or a is distinct from p_actor_id then
    raise exception 'TIMER_ACTOR_DENIED' using errcode='42501';
  end if;
  perform 1 from public.profiles p where p.id=a and p.organization_id=p_organization_id
    and lower(coalesce(p.status,''))='active' for share;
  if not found then raise exception 'TIMER_ACTOR_DENIED' using errcode='42501'; end if;
  select array_agg(q.id) into ids from (
    select pe.id from public.people pe where pe.organization_id=p_organization_id
      and pe.employment_status='active'
      and (pe.profile_id=a or pe.profile_id in
        (select l.profile_id from public.auth_profile_identity_links l where l.auth_user_id=a))
      order by pe.id limit 2 for share
  ) q;
  if coalesce(cardinality(ids),0)<>1 or ids[1] is distinct from w.assigned_person_id then
    raise exception 'TIMER_ACTOR_DENIED' using errcode='42501';
  end if;
  if w.created_by is null or lower(coalesce(w.status,'')) not in ('open','assigned','pending','planned','in_progress','paused') then
    raise exception 'TIMER_ORDER_NOT_ACTIVE' using errcode='55000';
  end if;
  note:=nullif(btrim(coalesce(p_notes,'')),'');
  if p_action='pause' and note is null then note:='Pausa registrada'; end if;
  -- Stop an abnormally long segment without treating uncertain time as hours
  -- worked. Keep the original start and end in the audit event for review.
  t:=clock_timestamp();
  if p_action in ('pause','terminate') and w.timer_status='running'
      and (w.timer_start_time is null or w.timer_start_time>t or t-w.timer_start_time>=interval '12 hours') then
    total:=greatest(coalesce(w.total_timer_seconds,0),coalesce(w.total_timer_minutes,0)*60);
    update public.maintenance_work_orders set timer_status=case when p_action='pause' then 'paused' else 'idle' end,
      timer_start_time=null,total_timer_seconds=total,total_timer_minutes=total/60,
      actual_duration_hours=total::numeric/3600,updated_at=t
      where id=p_work_order_id and organization_id=p_organization_id;
    insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
    values(p_organization_id,p_work_order_id,w.canonical_asset_id,'timer_'||p_action,t,a,p_actor_name,'public.maintenance_work_orders',p_work_order_id::text,
      'Cronómetro detenido; tramo pendiente de revisión',jsonb_build_object('action',p_action,'notes',note,
      'previous_status','running','new_status',case when p_action='pause' then 'paused' else 'idle' end,
      'unverified_start',w.timer_start_time,'unverified_end',t,'total_seconds',total,'requires_time_review',true));
    return jsonb_build_object('ok',true,'action',p_action,'timer_status',case when p_action='pause' then 'paused' else 'idle' end,
      'timer_start_time',null,'total_seconds',total,'total_minutes',total/60,'time_review_required',true);
  end if;
  return public.update_work_order_timer(p_organization_id,p_work_order_id,p_action,a,p_actor_name,note);
end; $$;
revoke all on function public.motil_assigned_timer_action_v1(uuid,uuid,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.motil_assigned_timer_action_v1(uuid,uuid,text,uuid,text,text) to service_role;
