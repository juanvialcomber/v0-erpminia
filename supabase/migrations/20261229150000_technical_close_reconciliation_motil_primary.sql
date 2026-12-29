-- MOTIL-native post-close technical reconciliation:
-- 1. Reviewers authorized by active jefe_mantencion role (not hardcoded names).
-- 2. Reviewer can assign MOTIL cost center with open-PO guard and audit event.
-- 3. Reviewer can document unavailable meter after close without backdating timestamps;
--    corrective finalize_cost accepts that immutable event. Laudus values are never imported here.
create or replace function public.motil_reconcile_technical_close_v1(
  p_organization_id uuid,p_work_order_id uuid,p_actor_id uuid,p_close_event_id bigint,
  p_request_id uuid,p_action text,p_payload jsonb
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp set timezone='UTC' as $$
declare
  w public.maintenance_work_orders%rowtype;
  c public.work_order_events%rowtype;
  prior public.work_order_events%rowtype;
  e public.work_order_events%rowtype;
  prev_event bigint:=0;
  prev_seq integer;
  snap_seq integer;
  a uuid;
  ids uuid[];
  reviewer_ids uuid[];
  assigned boolean:=false;
  reviewer boolean:=false;
  stage_id bigint;
  reading_id uuid;
  read_row public.asset_runtime_readings%rowtype;
  meter_evidence public.work_order_runtime_evidence%rowtype;
  meter_evidence_id uuid;
  pending public.work_order_events%rowtype;
  schedule public.preventive_maintenance_schedules%rowtype;
  schedule_id uuid;
  next_meter numeric;
  lower_bound timestamptz;
  upper_bound timestamptz;
  note text;
  total_before bigint;
  total_after bigint;
  verified bigint;
  max_seconds numeric;
  same_close_terminate boolean:=false;
  resolution text;
  event_kind text;
  event_id bigint;
  result jsonb;
  v_cost record;
  snapshot_id uuid;
  snapshot_closed_at timestamptz;
  evidence_before jsonb;
  existing_prior_reading boolean:=false;
  v_cost_center_id uuid;
  previous_cost_center uuid;
  previous_meter_evidence jsonb;
begin
  if p_organization_id is null or p_work_order_id is null or p_actor_id is null or
     p_request_id is null or p_close_event_id is null or p_close_event_id<=0 or
     p_action is null or p_action not in ('attach_meter','validate_meter','resolve_time','finalize_cost','assign_cost_center','mark_meter_unavailable') or
     p_payload is null or jsonb_typeof(p_payload)<>'object' then
    raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023';
  end if;
  select * into w from public.maintenance_work_orders
    where organization_id=p_organization_id and id=p_work_order_id for update;
  if not found then raise exception 'RECONCILE_ORDER_NOT_FOUND' using errcode='P0002'; end if;
  a:=public.current_application_user_id();
  if a is null or a is distinct from p_actor_id then raise exception 'RECONCILE_ACTOR_DENIED' using errcode='42501'; end if;
  perform 1 from public.profiles p where p.id=a and p.organization_id=p_organization_id
    and lower(coalesce(p.status,''))='active' for share;
  if not found then raise exception 'RECONCILE_ACTOR_DENIED' using errcode='42501'; end if;

  select array_agg(q.id) into ids from (
    select pe.id from public.people pe where pe.organization_id=p_organization_id
      and pe.employment_status='active' and (pe.profile_id=a or pe.profile_id in (
        select l.profile_id from public.auth_profile_identity_links l where l.auth_user_id=a
        union select linked.profile_id from public.auth_profile_identity_links own
          join public.auth_profile_identity_links linked on linked.auth_user_id=own.auth_user_id
          where own.profile_id=a))
      order by pe.id limit 2 for share
  ) q;
  assigned:=coalesce(cardinality(ids),0)=1 and ids[1] is not distinct from w.assigned_person_id;
  -- Reviewers are active maintenance chiefs (user_roles.role = jefe_mantencion), not hardcoded names.
  select array_agg(q.id) into reviewer_ids from (
    select pe.id from public.people pe where pe.organization_id=p_organization_id
      and pe.profile_id=a and pe.employment_status='active'
      and exists(select 1 from public.user_roles ur where ur.organization_id=p_organization_id
        and ur.user_id=pe.profile_id and ur.role='jefe_mantencion')
      order by pe.id limit 2 for share
  ) q;
  reviewer:=coalesce(cardinality(ids),0)=1 and coalesce(cardinality(reviewer_ids),0)=1
    and ids[1] is not distinct from reviewer_ids[1] and a is distinct from w.closed_by;
  if (p_action='attach_meter' and not (assigned or reviewer)) or
     (p_action<>'attach_meter' and not reviewer) then
    raise exception 'RECONCILE_ACTOR_DENIED' using errcode='42501';
  end if;

  select * into c from public.work_order_events where organization_id=p_organization_id
    and work_order_id=p_work_order_id and event_type='work_order_closed'
    order by id desc limit 1;
  if not found or c.id is distinct from p_close_event_id or c.payload->'technical_close' is distinct from 'true'::jsonb
    or w.created_by is null or w.status is distinct from 'completed' or w.closed_at is null
    or w.closed_by is distinct from c.actor_id or w.timer_status is distinct from 'idle'
    or w.timer_start_time is not null or c.event_at is distinct from w.closed_at then
    raise exception 'RECONCILE_CLOSE_CHANGED' using errcode='55000';
  end if;
  if coalesce(c.payload->>'previous_closure_sequence','') !~ '^[0-9]{1,9}$' then
    raise exception 'RECONCILE_SEQUENCE_INVALID' using errcode='55000';
  end if;
  prev_seq:=(c.payload->>'previous_closure_sequence')::integer;
  select * into prior from public.work_order_events where organization_id=p_organization_id
    and work_order_id=p_work_order_id and event_type='work_order_closed' and id<c.id
    order by id desc limit 1;
  if found then prev_event:=prior.id; end if;

  -- Exact idempotency: retries with a changed actor, action, closure or input are conflicts.
  select * into e from public.work_order_events where organization_id=p_organization_id
    and work_order_id=p_work_order_id and event_type in ('technical_close_meter_attached',
    'technical_close_meter_validated','technical_close_time_resolved','technical_close_cost_finalized',
    'technical_close_cost_center_assigned','technical_close_meter_unavailable')
    and payload->>'request_id'=p_request_id::text order by id desc limit 1;
  if found then
    if e.actor_id is distinct from a or e.payload->>'close_event_id' is distinct from c.id::text
       or e.payload->>'action' is distinct from p_action or e.payload->'input' is distinct from p_payload then
      raise exception 'RECONCILE_REQUEST_CONFLICT' using errcode='55000';
    end if;
    return jsonb_build_object('ok',true,'action',p_action,'close_event_id',c.id::text,
      'event_id',e.id::text,'idempotent',true,'result',e.payload->'result');
  end if;

  select coalesce(max(closure_sequence),0) into snap_seq from public.work_order_closure_cost_snapshots
    where organization_id=p_organization_id and work_order_id=p_work_order_id;
  if snap_seq<>prev_seq then raise exception 'RECONCILE_CYCLE_FINALIZED_OR_CHANGED' using errcode='55000'; end if;
  if exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=p_work_order_id
    and event_type='technical_close_cost_finalized' and payload->>'close_event_id'=c.id::text) then
    raise exception 'RECONCILE_CYCLE_FINALIZED_OR_CHANGED' using errcode='55000';
  end if;

  if p_action='assign_cost_center' then
    if p_payload - array['cost_center_id','evidence_note'] <> '{}'::jsonb or
      jsonb_typeof(p_payload->'cost_center_id') is distinct from 'string' or
      jsonb_typeof(p_payload->'evidence_note') is distinct from 'string' then
      raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023';
    end if;
    note:=btrim(p_payload->>'evidence_note');
    if length(note)<8 or length(note)>1500 then raise exception 'RECONCILE_EVIDENCE_REQUIRED' using errcode='22023'; end if;
    begin v_cost_center_id:=(p_payload->>'cost_center_id')::uuid; exception when invalid_text_representation then
      raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023'; end;
    if w.canonical_asset_id is null then raise exception 'RECONCILE_ASSET_REQUIRED' using errcode='55000'; end if;
    perform 1 from public.cost_centers cc where cc.organization_id=p_organization_id and cc.id=v_cost_center_id for share;
    if not found then raise exception 'RECONCILE_COST_CENTER_INVALID' using errcode='22023'; end if;
    if exists(select 1 from public.procurement_operational_orders o where o.organization_id=p_organization_id
      and o.work_order_id=w.id and o.status in ('issued','partially_received')) then
      raise exception 'RECONCILE_OPEN_PROCUREMENT' using errcode='55000';
    end if;
    previous_cost_center:=w.cost_center_id;
    update public.maintenance_work_orders set cost_center_id=v_cost_center_id,updated_at=clock_timestamp()
      where id=w.id and organization_id=p_organization_id;
    event_kind:='technical_close_cost_center_assigned';
    result:=jsonb_build_object('previous_cost_center_id',previous_cost_center,'cost_center_id',v_cost_center_id);
  elsif p_action='mark_meter_unavailable' then
    if p_payload - array['evidence_note'] <> '{}'::jsonb or
      jsonb_typeof(p_payload->'evidence_note') is distinct from 'string' then
      raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023';
    end if;
    note:=btrim(p_payload->>'evidence_note');
    if length(note)<8 or length(note)>1500 then raise exception 'RECONCILE_EVIDENCE_REQUIRED' using errcode='22023'; end if;
    if w.canonical_asset_id is null then raise exception 'RECONCILE_ASSET_REQUIRED' using errcode='55000'; end if;
    if exists(select 1 from public.preventive_maintenance_schedules where organization_id=p_organization_id
      and generated_work_order_id=w.id and enabled=true and coalesce(frequency_hours,0)>0) then
      raise exception 'RECONCILE_METER_PENDING' using errcode='55000';
    end if;
    if exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
      and event_type='technical_close_meter_validated' and payload->>'close_event_id'=c.id::text) then
      raise exception 'RECONCILE_METER_ALREADY_VALIDATED' using errcode='55000';
    end if;
    if exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
      and event_type='technical_close_meter_attached' and payload->>'close_event_id'=c.id::text) then
      raise exception 'RECONCILE_METER_ATTACHED_PENDING' using errcode='55000';
    end if;
    if exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
      and event_type='technical_close_meter_unavailable' and payload->>'close_event_id'=c.id::text) then
      raise exception 'RECONCILE_METER_UNAVAILABLE_RECORDED' using errcode='55000';
    end if;
    lower_bound:=greatest(coalesce(w.start_date::timestamptz,w.created_at),prior.event_at);
    if exists(select 1 from public.work_order_runtime_evidence re
      left join public.asset_runtime_readings ar on ar.id=re.runtime_reading_id and ar.organization_id=p_organization_id
        and ar.canonical_asset_id=w.canonical_asset_id
      where re.organization_id=p_organization_id and re.work_order_id=w.id and re.canonical_asset_id=w.canonical_asset_id
        and re.evidence_status='meter_reading' and ar.id is not null and ar.meter_hours>=0
        and re.recorded_at>=lower_bound and re.recorded_at<=w.closed_at
        and ar.recorded_at>=lower_bound and ar.recorded_at<=w.closed_at) then
      raise exception 'RECONCILE_METER_EVIDENCE_EXISTS' using errcode='55000';
    end if;
    select to_jsonb(re.*) into previous_meter_evidence from public.work_order_runtime_evidence re
      where re.organization_id=p_organization_id and re.work_order_id=w.id for update;
    insert into public.work_order_runtime_evidence(organization_id,work_order_id,canonical_asset_id,
      evidence_status,runtime_reading_id,unavailable_reason,notes,recorded_by,recorded_at,updated_at)
      values(p_organization_id,w.id,w.canonical_asset_id,'not_available',null,note,note,a,clock_timestamp(),clock_timestamp())
      on conflict (work_order_id) do update set evidence_status='not_available',runtime_reading_id=null,
        unavailable_reason=excluded.unavailable_reason,notes=excluded.notes,recorded_by=excluded.recorded_by,
        recorded_at=excluded.recorded_at,updated_at=excluded.updated_at
      returning id into meter_evidence_id;
    event_kind:='technical_close_meter_unavailable';
    result:=jsonb_build_object('unavailable_reason',note,'runtime_evidence_id',meter_evidence_id,
      'previous_runtime_evidence',previous_meter_evidence);
  elsif p_action in ('attach_meter','validate_meter') then

    if w.canonical_asset_id is null then raise exception 'RECONCILE_ASSET_REQUIRED' using errcode='55000'; end if;
    if exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=p_work_order_id
      and event_type='technical_close_meter_validated' and payload->>'close_event_id'=c.id::text) then
      raise exception 'RECONCILE_METER_ALREADY_VALIDATED' using errcode='55000';
    end if;
    if p_action='attach_meter' then
      if p_payload - array['reading_id','evidence_note'] <> '{}'::jsonb or
        jsonb_typeof(p_payload->'reading_id') is distinct from 'string' or
        jsonb_typeof(p_payload->'evidence_note') is distinct from 'string' then
        raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023';
      end if;
      note:=btrim(p_payload->>'evidence_note');
      if length(note)<8 or length(note)>1500 then raise exception 'RECONCILE_EVIDENCE_REQUIRED' using errcode='22023'; end if;
      begin reading_id:=(p_payload->>'reading_id')::uuid; exception when invalid_text_representation then
        raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023'; end;
      if exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
        and event_type='technical_close_meter_unavailable' and payload->>'close_event_id'=c.id::text) then
        raise exception 'RECONCILE_METER_UNAVAILABLE_RECORDED' using errcode='55000';
      end if;
    else
      if p_payload-array['attachment_event_id']<>'{}'::jsonb or coalesce(p_payload->>'attachment_event_id','') !~ '^[0-9]{1,18}$' then
        raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023'; end if;
      stage_id:=(p_payload->>'attachment_event_id')::bigint;
      select * into e from public.work_order_events where organization_id=p_organization_id
        and work_order_id=p_work_order_id and event_type='technical_close_meter_attached'
        and payload->>'close_event_id'=c.id::text order by id desc limit 1;
      if not found or e.id is distinct from stage_id or e.actor_id is not distinct from a then
        raise exception 'RECONCILE_ATTACHMENT_CHANGED_OR_NOT_INDEPENDENT' using errcode='55000';
      end if;
      reading_id:=(e.payload->'result'->>'reading_id')::uuid;
      note:=e.payload->'input'->>'evidence_note';
    end if;
    lower_bound:=greatest(coalesce(w.start_date::timestamptz,w.created_at),prior.event_at);
    select * into read_row from public.asset_runtime_readings where id=reading_id
      and organization_id=p_organization_id and canonical_asset_id=w.canonical_asset_id;
    if not found or lower_bound is null or read_row.recorded_at<lower_bound or read_row.recorded_at>w.closed_at
      or read_row.meter_hours is null or read_row.meter_hours<0
      or read_row.meter_hours::text in ('NaN','Infinity','-Infinity') then
      raise exception 'RECONCILE_READING_OUT_OF_CYCLE' using errcode='55000';
    end if;
    if p_action='attach_meter' then
      event_kind:='technical_close_meter_attached';
      result:=jsonb_build_object('reading_id',read_row.id,'meter_hours',read_row.meter_hours,'recorded_at',read_row.recorded_at);
    else
      if e.payload->'result'->>'meter_hours' is distinct from read_row.meter_hours::text
        or (e.payload->'result'->>'recorded_at')::timestamptz is distinct from read_row.recorded_at then
        raise exception 'RECONCILE_READING_CHANGED' using errcode='55000';
      end if;
      select * into meter_evidence from public.work_order_runtime_evidence where work_order_id=w.id for update;
      if found then
        if meter_evidence.organization_id is distinct from p_organization_id
          or meter_evidence.canonical_asset_id is distinct from w.canonical_asset_id then
          raise exception 'RECONCILE_EXISTING_EVIDENCE_CONFLICT' using errcode='55000';
        end if;
        if meter_evidence.runtime_reading_id is not null and meter_evidence.runtime_reading_id is distinct from reading_id then
          -- Reopened OTs keep a single canonical evidence pointer. Change it only when
          -- both the prior real reading and the evidence admission time prove it
          -- belongs to the previous closure; ambiguous/current evidence stays untouched.
          existing_prior_reading:=prev_event>0
            and prior.event_at is not null and meter_evidence.recorded_at is not null
            and lower_bound is not null and meter_evidence.recorded_at<lower_bound
            and meter_evidence.evidence_status='meter_reading'
            and exists(select 1 from public.asset_runtime_readings old_meter
              where old_meter.id=meter_evidence.runtime_reading_id
                and old_meter.organization_id=p_organization_id
                and old_meter.canonical_asset_id=w.canonical_asset_id
                and old_meter.recorded_at<=prior.event_at and old_meter.recorded_at<lower_bound
                and old_meter.meter_hours>=0 and old_meter.meter_hours::text not in ('NaN','Infinity','-Infinity'));
          if not coalesce(existing_prior_reading,false) then
            raise exception 'RECONCILE_EXISTING_EVIDENCE_CONFLICT' using errcode='55000';
          end if;
        end if;
        evidence_before:=to_jsonb(meter_evidence);
      end if;
      -- A current hour schedule may only advance on the pending marker written by the technical close.
      select * into pending from public.work_order_events where organization_id=p_organization_id
        and work_order_id=w.id and event_type='preventive_meter_review_required' and id>prev_event and id<c.id
        order by id desc limit 1;
      if found then
        if (select count(*) from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
           and event_type='preventive_meter_review_required' and id>prev_event and id<c.id)<>1 then
          raise exception 'RECONCILE_SCHEDULE_AMBIGUOUS' using errcode='55000'; end if;
        schedule_id:=(pending.payload->>'schedule_id')::uuid;
        select * into schedule from public.preventive_maintenance_schedules where id=schedule_id
          and organization_id=p_organization_id for update;
        if not found or schedule.generated_work_order_id is distinct from w.id
          or schedule.canonical_asset_id is distinct from w.canonical_asset_id or schedule.enabled is distinct from true
          or schedule.frequency_hours is null or schedule.frequency_hours<=0
          or schedule.next_due_meter is distinct from (pending.payload->>'previous_due_meter')::numeric
          or (schedule.last_executed_meter is not null and read_row.meter_hours<schedule.last_executed_meter)
          or exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
              and event_type='preventive_hour_cycle_advanced' and id>prev_event and (source_record_id=schedule_id::text or payload->>'schedule_id'=schedule_id::text)) then
          raise exception 'RECONCILE_SCHEDULE_CHANGED' using errcode='55000';
        end if;
        next_meter:=read_row.meter_hours+schedule.frequency_hours;
        update public.preventive_maintenance_schedules set last_executed_date=(w.closed_at at time zone 'America/Santiago')::date,
          last_executed_meter=read_row.meter_hours,current_meter_snapshot=greatest(coalesce(current_meter_snapshot,read_row.meter_hours),read_row.meter_hours),
          next_due_meter=next_meter,generated_work_order_id=null,updated_at=clock_timestamp()
          where id=schedule_id and organization_id=p_organization_id;
        insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
        values(p_organization_id,w.id,w.canonical_asset_id,'preventive_hour_cycle_advanced',a,'preventive_maintenance_schedules',schedule_id::text,
          'Pauta preventiva horaria conciliada después del cierre técnico',
          jsonb_build_object('close_event_id',c.id::text,'schedule_id',schedule_id,'closing_meter',read_row.meter_hours,
            'frequency_hours',schedule.frequency_hours,'previous_due_meter',schedule.next_due_meter,'next_due_meter',next_meter,'runtime_reading_id',read_row.id));
      elsif exists(select 1 from public.preventive_maintenance_schedules where organization_id=p_organization_id
        and generated_work_order_id=w.id and enabled=true and coalesce(frequency_hours,0)>0) then
        raise exception 'RECONCILE_SCHEDULE_MARKER_MISSING' using errcode='55000';
      end if;
      -- Existing evidence is not deleted: keep the earlier full row in the immutable review event.
      -- A different current/ambiguous meter has failed closed; a proven prior-cycle
      -- pointer may be replaced without deleting the actual old reading.
      if meter_evidence.id is null then
        insert into public.work_order_runtime_evidence(organization_id,work_order_id,canonical_asset_id,
          evidence_status,runtime_reading_id,unavailable_reason,notes,recorded_by,recorded_at,updated_at)
        values(p_organization_id,w.id,w.canonical_asset_id,'meter_reading',read_row.id,null,note,a,clock_timestamp(),clock_timestamp())
        returning id into meter_evidence_id;
      elsif meter_evidence.runtime_reading_id is null or existing_prior_reading then
        update public.work_order_runtime_evidence set evidence_status='meter_reading',runtime_reading_id=read_row.id,
          unavailable_reason=null,notes=note,recorded_by=a,recorded_at=clock_timestamp(),updated_at=clock_timestamp()
          where id=meter_evidence.id and organization_id=p_organization_id returning id into meter_evidence_id;
      else meter_evidence_id:=meter_evidence.id;
      end if;
      event_kind:='technical_close_meter_validated';
      result:=jsonb_build_object('attachment_event_id',stage_id::text,'reading_id',read_row.id,'meter_hours',read_row.meter_hours,
        'recorded_at',read_row.recorded_at,'runtime_evidence_id',meter_evidence_id,'previous_runtime_evidence',evidence_before,
        'schedule_id',schedule_id,'next_due_meter',next_meter);
    end if;
  elsif p_action='resolve_time' then
    if p_payload-array['timer_event_id','resolution','verified_seconds','evidence_note']<>'{}'::jsonb
      or coalesce(p_payload->>'timer_event_id','') !~ '^[0-9]{1,18}$'
      or jsonb_typeof(p_payload->'resolution') is distinct from 'string'
      or jsonb_typeof(p_payload->'evidence_note') is distinct from 'string' then
      raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023'; end if;
    stage_id:=(p_payload->>'timer_event_id')::bigint;
    resolution:=p_payload->>'resolution';
    note:=btrim(p_payload->>'evidence_note');
    if length(note)<8 or length(note)>1500 then raise exception 'RECONCILE_EVIDENCE_REQUIRED' using errcode='22023'; end if;
    select * into e from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
      and id=stage_id and id>prev_event and id<c.id and event_type in ('timer_pause','timer_terminate')
      and payload->'requires_time_review'='true'::jsonb;
    if not found then raise exception 'RECONCILE_TIME_EVENT_OUT_OF_CYCLE' using errcode='55000'; end if;
    if exists(select 1 from public.work_order_events where organization_id=p_organization_id and work_order_id=w.id
      and event_type='technical_close_time_resolved' and payload->>'close_event_id'=c.id::text
      and payload->'result'->>'timer_event_id'=stage_id::text) then
      raise exception 'RECONCILE_TIME_ALREADY_RESOLVED' using errcode='55000'; end if;
    total_before:=greatest(coalesce(w.total_timer_seconds,0)::bigint,coalesce(w.total_timer_minutes,0)::bigint*60);
    total_after:=total_before;
    if resolution='verified' then
      if jsonb_typeof(p_payload->'verified_seconds') is distinct from 'number'
        or coalesce(p_payload->>'verified_seconds','') !~ '^[0-9]{1,10}$' then
        raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023'; end if;
      verified:=(p_payload->>'verified_seconds')::bigint;
      begin
        lower_bound:=(e.payload->>'unverified_start')::timestamptz;
        upper_bound:=(e.payload->>'unverified_end')::timestamptz;
      exception when datetime_field_overflow or invalid_datetime_format then
        raise exception 'RECONCILE_TIME_INTERVAL_INVALID' using errcode='55000'; end;
      -- The production technical-close function calls the stale terminate writer
      -- in the same transaction: its clock_timestamp() is later than the close's
      -- transaction-start now(). Admit that exact final timer event only, not a
      -- general date tolerance and not an earlier/unrelated stop.
      same_close_terminate:=coalesce(
        e.event_type='timer_terminate' and c.payload->'time_review_required'='true'::jsonb
        and e.actor_id=c.actor_id and e.source_table='public.maintenance_work_orders'
        and e.source_record_id=w.id::text and e.payload->>'action'='terminate'
        and e.payload->>'previous_status'='running' and e.payload->>'new_status'='idle'
        and e.event_at=upper_bound
        and not exists(select 1 from public.work_order_events later_timer
          where later_timer.organization_id=p_organization_id and later_timer.work_order_id=w.id
            and later_timer.id>e.id and later_timer.id<c.id and left(later_timer.event_type,6)='timer_'),false);
      if lower_bound is null or upper_bound is null or lower_bound>upper_bound
        or (upper_bound>w.closed_at and not same_close_terminate)
        or not isfinite(lower_bound) or not isfinite(upper_bound) then
        raise exception 'RECONCILE_TIME_INTERVAL_INVALID' using errcode='55000'; end if;
      max_seconds:=floor(extract(epoch from upper_bound-lower_bound));
      if verified<=0 or verified>max_seconds or total_before+verified>2147483647 then
        raise exception 'RECONCILE_TIME_OUT_OF_RANGE' using errcode='22023'; end if;
      total_after:=total_before+verified;
      if verified>0 then
        -- An independently entered larger duration may overlap the uncertain interval.
        if coalesce(w.actual_duration_hours,0)>total_before::numeric/3600+0.005 then
          raise exception 'RECONCILE_DURATION_CONFLICT' using errcode='55000';
        end if;
        update public.maintenance_work_orders set total_timer_seconds=total_after::integer,
          total_timer_minutes=(total_after/60)::integer,actual_duration_hours=total_after::numeric/3600,
          updated_at=clock_timestamp() where id=w.id and organization_id=p_organization_id;
      end if;
    elsif resolution='exclude' then
      if p_payload?'verified_seconds' and p_payload->'verified_seconds'<>'null'::jsonb then
        raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023'; end if;
      verified:=null;
    else raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023';
    end if;
    event_kind:='technical_close_time_resolved';
    result:=jsonb_build_object('timer_event_id',stage_id::text,'resolution',resolution,'verified_seconds',verified,
      'added_seconds',coalesce(verified,0),'consolidated_seconds',total_after,'unknown_time_excluded',resolution='exclude');
  else
    if p_payload-array['evidence_note']<>'{}'::jsonb or jsonb_typeof(p_payload->'evidence_note') is distinct from 'string' then
      raise exception 'RECONCILE_INPUT_INVALID' using errcode='22023'; end if;
    note:=btrim(p_payload->>'evidence_note');
    if length(note)<8 or length(note)>1500 then raise exception 'RECONCILE_EVIDENCE_REQUIRED' using errcode='22023'; end if;
    if exists(select 1 from public.work_order_events t where t.organization_id=p_organization_id and t.work_order_id=w.id
      and t.id>prev_event and t.id<c.id and t.event_type in ('timer_pause','timer_terminate')
      and t.payload->'requires_time_review'='true'::jsonb and not exists (
        select 1 from public.work_order_events r where r.organization_id=p_organization_id and r.work_order_id=w.id
          and r.event_type='technical_close_time_resolved' and r.payload->>'close_event_id'=c.id::text
          and r.payload->'result'->>'timer_event_id'=t.id::text)) then
      raise exception 'RECONCILE_TIME_PENDING' using errcode='55000'; end if;
    if (exists(select 1 from public.work_order_events t where t.organization_id=p_organization_id and t.work_order_id=w.id
        and t.id>prev_event and t.id<c.id and t.event_type='preventive_meter_review_required')
      or exists(select 1 from public.work_order_events t where t.organization_id=p_organization_id and t.work_order_id=w.id
        and t.event_type='technical_close_meter_attached' and t.payload->>'close_event_id'=c.id::text))
      and not exists(select 1 from public.work_order_events r where r.organization_id=p_organization_id and r.work_order_id=w.id
        and r.event_type='technical_close_meter_validated' and r.payload->>'close_event_id'=c.id::text) then
      raise exception 'RECONCILE_METER_PENDING' using errcode='55000'; end if;
    if exists(select 1 from public.preventive_maintenance_schedules where organization_id=p_organization_id
      and generated_work_order_id=w.id and enabled=true and coalesce(frequency_hours,0)>0) then
      raise exception 'RECONCILE_METER_PENDING' using errcode='55000'; end if;
    -- Corrective closures historically accept a real meter or documented unavailable reason.
    -- Never silently inherit a previous closure cycle's evidence and never manufacture a reading.
    if lower(coalesce(w.work_type,'')) in ('corrective','correctivo') and not exists (
      select 1 from public.work_order_events r where r.organization_id=p_organization_id and r.work_order_id=w.id
      and r.event_type='technical_close_meter_validated' and r.payload->>'close_event_id'=c.id::text)
      and not exists (
      select 1 from public.work_order_events r where r.organization_id=p_organization_id and r.work_order_id=w.id
      and r.event_type='technical_close_meter_unavailable' and r.payload->>'close_event_id'=c.id::text)
      and not exists (select 1 from public.work_order_runtime_evidence re
        left join public.asset_runtime_readings ar on ar.id=re.runtime_reading_id and ar.organization_id=p_organization_id
          and ar.canonical_asset_id=w.canonical_asset_id
        where re.organization_id=p_organization_id and re.work_order_id=w.id and re.canonical_asset_id=w.canonical_asset_id
          and re.recorded_at>=greatest(coalesce(w.start_date::timestamptz,w.created_at),prior.event_at)
          and re.recorded_at<=w.closed_at
          and ((re.evidence_status='not_available' and re.runtime_reading_id is null and nullif(btrim(re.unavailable_reason),'') is not null)
            or (re.evidence_status='meter_reading' and ar.id is not null and ar.meter_hours>=0
              and ar.meter_hours::text not in ('NaN','Infinity','-Infinity')
              and ar.recorded_at>=greatest(coalesce(w.start_date::timestamptz,w.created_at),prior.event_at) and ar.recorded_at<=w.closed_at))) then
      raise exception 'RECONCILE_METER_PENDING' using errcode='55000'; end if;
    if w.canonical_asset_id is null or w.cost_center_id is null then raise exception 'RECONCILE_COST_IDENTITY_REQUIRED' using errcode='55000'; end if;
    if exists(select 1 from public.work_order_standard_plan_execution_v1 where organization_id=p_organization_id
      and work_order_id=w.id and execution_status='pending') then raise exception 'RECONCILE_STANDARD_PLAN_PENDING' using errcode='55000'; end if;
    -- Freeze canonical cost only; no estimated amount, ledger change or procurement mutation.
    -- Parent FOR UPDATE prevents new child FK references. Lock existing source rows and
    -- receipt parents while reading the canonical view to prevent concurrent edits.
    perform 1 from public.work_order_parts where organization_id=p_organization_id and work_order_id=w.id for share;
    perform 1 from public.work_order_labor_entries where organization_id=p_organization_id and work_order_id=w.id for share;
    perform 1 from public.work_order_external_services where organization_id=p_organization_id and work_order_id=w.id for share;
    perform 1 from public.work_order_material_requirements where organization_id=p_organization_id and work_order_id=w.id for share;
    perform 1 from public.procurement_operational_orders where organization_id=p_organization_id and work_order_id=w.id for update;
    perform 1 from public.procurement_operational_receipts r join public.procurement_operational_orders o
      on o.organization_id=r.organization_id and o.id=r.order_id where o.organization_id=p_organization_id and o.work_order_id=w.id for update of r;
    perform 1 from public.procurement_operational_receipt_lines l join public.procurement_operational_receipts r
      on l.organization_id=r.organization_id and l.receipt_id=r.id join public.procurement_operational_orders o
      on o.organization_id=r.organization_id and o.id=r.order_id where o.organization_id=p_organization_id and o.work_order_id=w.id for share of l;
    select * into v_cost from public.work_order_final_cost_v1 where organization_id=p_organization_id and work_order_id=w.id;
    if not found or v_cost.external_cost_conflict is distinct from false or coalesce(v_cost.external_cost_basis,'') not in ('none','legacy_external','external_services')
      or coalesce(v_cost.pending_parts,-1)<>0 or coalesce(v_cost.open_labor_entries,-1)<>0
      or coalesce(v_cost.open_procurement_orders,-1)<>0 or coalesce(v_cost.pending_external_services,-1)<>0
      or coalesce(v_cost.unmet_material_requirements,-1)<>0 or v_cost.parts_cost is null or v_cost.labor_cost is null
      or v_cost.external_services_cost is null or v_cost.legacy_external_cost is null or v_cost.effective_external_cost is null
      or v_cost.total_cost is null or v_cost.total_cost is distinct from v_cost.parts_cost+v_cost.labor_cost+v_cost.effective_external_cost
      or v_cost.total_cost::text in ('NaN','Infinity','-Infinity') or v_cost.procurement_currency_count is null
      then raise exception 'RECONCILE_COST_PENDING_OR_CONFLICT' using errcode='55000'; end if;
    snapshot_closed_at:=w.closed_at;
    insert into public.work_order_closure_cost_snapshots(organization_id,work_order_id,closure_sequence,canonical_asset_id,cost_center_id,
      parts_cost,labor_cost,external_services_cost,legacy_external_cost,effective_external_cost,procurement_received_cost,
      procurement_currency,procurement_currency_count,total_cost,external_cost_basis,closed_by,closed_at)
      values(p_organization_id,w.id,prev_seq+1,w.canonical_asset_id,w.cost_center_id,
        v_cost.parts_cost,v_cost.labor_cost,v_cost.external_services_cost,v_cost.legacy_external_cost,v_cost.effective_external_cost,
        v_cost.procurement_received_cost,v_cost.procurement_currency,v_cost.procurement_currency_count,v_cost.total_cost,
        v_cost.external_cost_basis,w.closed_by,snapshot_closed_at) returning id into snapshot_id;
    event_kind:='technical_close_cost_finalized';
    result:=jsonb_build_object('closure_sequence',prev_seq+1,'snapshot_id',snapshot_id,'total_cost',v_cost.total_cost,
      'parts_cost',v_cost.parts_cost,'labor_cost',v_cost.labor_cost,'external_cost',v_cost.effective_external_cost,
      'cost_basis','canonical_view_at_reconciliation','snapshot_closed_at',snapshot_closed_at);
  end if;
  insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
    values(p_organization_id,w.id,w.canonical_asset_id,event_kind,a,'maintenance_work_orders',w.id::text,
      'Conciliación posterior del cierre técnico',
      jsonb_build_object('close_event_id',c.id::text,'request_id',p_request_id::text,'action',p_action,
        'input',p_payload,'result',result)) returning id into event_id;
  return jsonb_build_object('ok',true,'action',p_action,'close_event_id',c.id::text,
    'event_id',event_id::text,'idempotent',false,'result',result);
end; $$;
revoke all on function public.motil_reconcile_technical_close_v1(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.motil_reconcile_technical_close_v1(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;
