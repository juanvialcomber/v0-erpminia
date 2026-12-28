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
        (select l.profile_id from public.auth_profile_identity_links l where l.auth_user_id=a
         union select linked.profile_id from public.auth_profile_identity_links own
           join public.auth_profile_identity_links linked on linked.auth_user_id=own.auth_user_id
           where own.profile_id=a))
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

-- A technical close can leave the preventive meter unresolved. The schedule
-- stays linked and is not advanced without a real reading.
create or replace function public.advance_hour_schedule_on_work_order_close_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $function$
declare v_schedule public.preventive_maintenance_schedules%rowtype; v_evidence record; v_meter numeric;
begin
  if new.status <> 'completed' or old.status='completed' then return new; end if;
  select * into v_schedule from public.preventive_maintenance_schedules
    where generated_work_order_id=new.id and enabled=true and coalesce(frequency_hours,0)>0 for update;
  if not found then return new; end if;
  select re.evidence_status,re.runtime_reading_id,rr.meter_hours into v_evidence
    from public.work_order_runtime_evidence re
    left join public.asset_runtime_readings rr on rr.id=re.runtime_reading_id and rr.organization_id=re.organization_id and rr.canonical_asset_id=re.canonical_asset_id
    where re.organization_id=new.organization_id and re.work_order_id=new.id;
  if not found or v_evidence.evidence_status <> 'meter_reading' or v_evidence.runtime_reading_id is null or v_evidence.meter_hours is null then
    if current_setting('motil.assigned_technical_close',true) is distinct from 'on' then
      raise exception 'La OT preventiva por horas requiere una lectura real de horómetro antes de cerrar';
    end if;
    insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
    values(new.organization_id,new.id,new.canonical_asset_id,'preventive_meter_review_required',public.current_application_user_id(),
      'preventive_maintenance_schedules',v_schedule.id::text,'Horómetro pendiente; pauta preventiva no avanzada',
      jsonb_build_object('schedule_id',v_schedule.id,'previous_due_meter',v_schedule.next_due_meter,'requires_review',true));
    return new;
  end if;
  v_meter:=v_evidence.meter_hours;
  update public.preventive_maintenance_schedules set last_executed_date=current_date,last_executed_meter=v_meter,
    current_meter_snapshot=v_meter,next_due_meter=v_meter+frequency_hours,generated_work_order_id=null,updated_at=now()
    where id=v_schedule.id;
  insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
  values(new.organization_id,new.id,new.canonical_asset_id,'preventive_hour_cycle_advanced',public.current_application_user_id(),
    'preventive_maintenance_schedules',v_schedule.id::text,'Pauta preventiva horaria avanzó después del cierre con horómetro real',
    jsonb_build_object('closing_meter',v_meter,'frequency_hours',v_schedule.frequency_hours,'previous_due_meter',v_schedule.next_due_meter,'next_due_meter',v_meter+v_schedule.frequency_hours));
  return new;
end $function$;

create or replace function public.motil_assigned_technical_close_v1(
  p_organization_id uuid,p_work_order_id uuid,p_actor_id uuid,p_request_id uuid
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare w public.maintenance_work_orders%rowtype; a uuid; ids uuid[]; event_id bigint; timer_result jsonb; previous_sequence integer;
begin
  if p_request_id is null then raise exception 'Invalid request' using errcode='22023'; end if;
  select * into w from public.maintenance_work_orders where organization_id=p_organization_id and id=p_work_order_id for update;
  if not found then raise exception 'Work order not found' using errcode='P0002'; end if;
  a:=public.current_application_user_id();
  if a is null or a is distinct from p_actor_id then raise exception 'TIMER_ACTOR_DENIED' using errcode='42501'; end if;
  perform 1 from public.profiles p where p.id=a and p.organization_id=p_organization_id and lower(coalesce(p.status,''))='active' for share;
  if not found then raise exception 'TIMER_ACTOR_DENIED' using errcode='42501'; end if;
  select array_agg(q.id) into ids from (select pe.id from public.people pe where pe.organization_id=p_organization_id
    and pe.employment_status='active' and (pe.profile_id=a or pe.profile_id in
      (select l.profile_id from public.auth_profile_identity_links l where l.auth_user_id=a
         union select linked.profile_id from public.auth_profile_identity_links own
           join public.auth_profile_identity_links linked on linked.auth_user_id=own.auth_user_id
           where own.profile_id=a)) order by pe.id limit 2 for share) q;
  if coalesce(cardinality(ids),0)<>1 or ids[1] is distinct from w.assigned_person_id then
    raise exception 'TIMER_ACTOR_DENIED' using errcode='42501';
  end if;
  if lower(coalesce(w.status,''))='completed' then
    select e.id into event_id from public.work_order_events e where e.organization_id=p_organization_id and e.work_order_id=p_work_order_id
      and e.event_type='work_order_closed' and e.actor_id=a and e.payload->>'request_id'=p_request_id::text order by e.id desc limit 1;
    if event_id is null then raise exception 'CLOSE_ORDER_CHANGED' using errcode='55000'; end if;
    return jsonb_build_object('order_id',p_work_order_id,'request_id',p_request_id,'event_id',event_id,'idempotent',true);
  end if;
  if w.created_by is null or lower(coalesce(w.status,'')) not in ('open','assigned','pending','planned','in_progress','paused') then
    raise exception 'TIMER_ORDER_NOT_ACTIVE' using errcode='55000';
  end if;
  if w.timer_status in ('running','paused') then
    timer_result:=public.motil_assigned_timer_action_v1(p_organization_id,p_work_order_id,'terminate',a,null,null);
  end if;
  select coalesce(max(closure_sequence),0) into previous_sequence from public.work_order_closure_cost_snapshots
    where organization_id=p_organization_id and work_order_id=p_work_order_id;
  perform set_config('motil.assigned_technical_close','on',true);
  update public.maintenance_work_orders set status='completed',completion_date=now(),closed_at=now(),closed_by=a,updated_at=now()
    where organization_id=p_organization_id and id=p_work_order_id;
  perform set_config('motil.assigned_technical_close','off',true);
  insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
    values(p_organization_id,p_work_order_id,w.canonical_asset_id,'work_order_closed',now(),a,'maintenance_work_orders',p_work_order_id::text,
      'Cierre técnico registrado; antecedentes y costos pendientes de revisión',
      jsonb_build_object('request_id',p_request_id,'technical_close',true,'previous_closure_sequence',previous_sequence,'cost_snapshot_pending',true,'evidence_review_pending',true,
        'time_review_required',coalesce((timer_result->>'time_review_required')::boolean,false))) returning id into event_id;
  return jsonb_build_object('order_id',p_work_order_id,'request_id',p_request_id,'event_id',event_id,'idempotent',false);
end; $$;
revoke all on function public.motil_assigned_technical_close_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.motil_assigned_technical_close_v1(uuid,uuid,uuid,uuid) to service_role;

-- A snapshot from an earlier cycle cannot represent a pending technical close.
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
where s.rn=1 and not exists (
  select 1 from lateral (
    select e.payload from public.work_order_events e
    where e.organization_id=s.organization_id and e.work_order_id=s.work_order_id
      and e.event_type='work_order_closed' order by e.id desc limit 1
  ) last_close
  where last_close.payload->>'technical_close'='true'
    and (case when coalesce(last_close.payload->>'previous_closure_sequence','') ~ '^[0-9]+$'
       then (last_close.payload->>'previous_closure_sequence')::numeric else 1e20 end) >= s.closure_sequence
);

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
  from public.maintenance_cost_intelligence_base_v1 s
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
  from public.maintenance_cost_intelligence_base_v1 s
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
