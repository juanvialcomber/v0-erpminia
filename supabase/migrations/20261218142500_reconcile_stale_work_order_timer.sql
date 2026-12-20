-- Reconcile a single still-running stale segment, only with a user-confirmed actual stop time.
create or replace function public.reconcile_stale_work_order_timer(
  p_organization_id uuid,
  p_work_order_id uuid,
  p_expected_start timestamptz,
  p_stopped_at timestamptz,
  p_actor_id uuid,
  p_actor_name text,
  p_notes text
)
returns jsonb
language plpgsql
security invoker
set search_path to public, pg_temp
as $function$
declare
  v_order public.maintenance_work_orders%rowtype;
  v_now timestamptz := now();
  v_elapsed integer;
  v_total integer;
  v_note text := btrim(coalesce(p_notes, ''));
begin
  if p_actor_id is null or length(v_note) not between 5 and 500 then
    raise exception 'Indica el motivo de la corrección (entre 5 y 500 caracteres).' using errcode='22023';
  end if;
  select * into v_order
    from public.maintenance_work_orders
    where organization_id=p_organization_id and id=p_work_order_id
    for update;
  if not found then
    raise exception 'OT no encontrada.' using errcode='P0002';
  end if;
  if v_order.created_by is null or v_order.assigned_person_id is null
     or lower(coalesce(v_order.status,'')) in ('completed','closed','cancelled','canceled')
     or v_order.timer_status is distinct from 'running' or v_order.timer_start_time is null
     or v_order.timer_start_time is distinct from p_expected_start
     or v_now-v_order.timer_start_time < interval '12 hours' then
    raise exception 'La OT o el cronómetro cambió. Actualiza la ficha antes de corregirlo.' using errcode='55000';
  end if;
  if p_stopped_at is null or p_stopped_at<v_order.timer_start_time or p_stopped_at>v_now then
    raise exception 'La pausa real debe estar entre el inicio del cronómetro y ahora.' using errcode='22023';
  end if;

  v_elapsed := floor(extract(epoch from (p_stopped_at-v_order.timer_start_time)))::integer;
  v_total := greatest(coalesce(v_order.total_timer_seconds,0),coalesce(v_order.total_timer_minutes,0)*60)+v_elapsed;

  update public.maintenance_work_orders
    set timer_status='paused',timer_start_time=null,total_timer_seconds=v_total,
        total_timer_minutes=v_total/60,actual_duration_hours=v_total::numeric/3600,updated_at=v_now
    where organization_id=p_organization_id and id=p_work_order_id;

  insert into public.work_order_events (
    organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,
    source_table,source_record_id,summary,payload
  ) values (
    p_organization_id,p_work_order_id,v_order.canonical_asset_id,'timer_pause',v_now,p_actor_id,p_actor_name,
    'public.maintenance_work_orders',p_work_order_id::text,'Pausa histórica confirmada: '||v_note,
    jsonb_build_object('action','pause','previous_status','running','new_status','paused',
      'recovery','confirmed_stale_timer','notes',v_note,'original_timer_start',v_order.timer_start_time,
      'confirmed_stopped_at',p_stopped_at,'elapsed_seconds',v_elapsed,'total_seconds',v_total,
      'elapsed_minutes',v_elapsed/60,'total_minutes',v_total/60)
  );
  return jsonb_build_object('ok',true,'timer_status','paused','timer_start_time',null,
    'total_seconds',v_total,'total_minutes',v_total/60,'paused_at',p_stopped_at);
end;
$function$;

revoke all on function public.reconcile_stale_work_order_timer(uuid,uuid,timestamptz,timestamptz,uuid,text,text) from public,anon,authenticated;
grant execute on function public.reconcile_stale_work_order_timer(uuid,uuid,timestamptz,timestamptz,uuid,text,text) to service_role;
