-- MB-11 REVIEW ONLY: install after MB-09/10 in disposable fixture; not a migration.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_validate_timer_actor_v1(p_org uuid,p_ot uuid,p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; ids uuid[]; cargo text; site text; elevated boolean:=false;
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'TIMER_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 IF a IS NULL OR a IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'TIMER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=a AND organization_id=p_org AND lower(coalesce(status,''))='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TIMER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT array_agg(q.id) INTO ids FROM(SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.employment_status='active' AND (pe.profile_id=a OR pe.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 IF p.cargo_id IS NOT NULL THEN
  SELECT lower(trim(c.name)) INTO cargo FROM public.cargos c WHERE c.id=p.cargo_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TIMER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 site:=CASE cargo WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
 IF site IS NOT NULL AND (coalesce(cardinality(ids),0)<>1 OR CASE WHEN w.workshop_site IS NULL THEN w.assigned_person_id IS DISTINCT FROM ids[1] ELSE w.workshop_site IS DISTINCT FROM site END) THEN RAISE EXCEPTION 'TIMER_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
 BEGIN PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);
 EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM='CLOSE_WORKSHOP_DENIED' THEN RAISE EXCEPTION 'TIMER_WORKSHOP_DENIED' USING ERRCODE='42501'; ELSE RAISE; END IF; END;
 IF lower(coalesce(p.role,''))<>'tecnico' THEN
  IF lower(coalesce(p.role,'')) IN ('admin','superadmin','super_admin') THEN elevated:=true;
  ELSE PERFORM 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED' FOR SHARE; elevated:=FOUND; END IF;
 END IF;
 IF NOT elevated AND NOT coalesce(cardinality(ids)=1 AND ids[1]=w.assigned_person_id,false) THEN RAISE EXCEPTION 'TIMER_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
END;$fn$;

CREATE OR REPLACE FUNCTION public.update_work_order_timer(p_organization_id uuid, p_work_order_id uuid, p_action text, p_actor_id uuid DEFAULT NULL::uuid, p_actor_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_wo public.maintenance_work_orders%rowtype;
  v_now timestamptz;
  v_new_status text;
  v_new_start timestamptz;
  v_total_seconds integer;
  v_elapsed_seconds integer := 0;
  v_total_minutes integer;
  v_pause_reason text;
  v_summary text;
begin
  if p_action is null or p_action not in ('play', 'pause', 'resume', 'terminate') then
    raise exception 'Invalid timer action: %', p_action using errcode = '22023';
  end if;

  v_pause_reason := nullif(trim(coalesce(p_notes, '')), '');
  if p_action = 'pause' and v_pause_reason is null then
    raise exception 'Debes indicar por qué pausas la orden de trabajo.' using errcode = '22023';
  end if;

  select *
    into v_wo
    from public.maintenance_work_orders
   where id = p_work_order_id
     and organization_id = p_organization_id
   for update;

  if not found then
    raise exception 'Work order not found' using errcode = 'P0002';
  end if;

  IF v_wo.created_by IS NULL OR lower(coalesce(v_wo.status,'')) NOT IN ('open','assigned','pending','planned','in_progress','paused') THEN
    RAISE EXCEPTION 'TIMER_ORDER_NOT_ACTIVE' USING ERRCODE='55000';
  END IF;
  PERFORM public.motil_validate_timer_actor_v1(p_organization_id,p_work_order_id,p_actor_id);
  -- Measure only after all authorization and order locks.
  v_now := clock_timestamp();
  IF p_action IN ('pause','terminate') AND v_wo.timer_status='running'
     AND (v_wo.timer_start_time IS NULL OR v_wo.timer_start_time>v_now OR v_now-v_wo.timer_start_time>=interval '12 hours') THEN
    RAISE EXCEPTION 'TIMER_RECOVERY_REQUIRED' USING ERRCODE='55000';
  END IF;

  if p_action in ('play', 'resume') and v_wo.assigned_person_id is null then
    raise exception 'Asigne un responsable antes de iniciar el trabajo' using errcode = '55000';
  end if;

  if p_action in ('play', 'resume')
     and lower(coalesce(v_wo.status, '')) in ('completed', 'closed', 'cancelled', 'canceled') then
    raise exception 'No se puede iniciar trabajo sobre una OT finalizada o cancelada' using errcode = '55000';
  end if;

  v_new_status := coalesce(v_wo.timer_status, 'idle');
  v_new_start := v_wo.timer_start_time;
  v_total_seconds := greatest(
    coalesce(v_wo.total_timer_seconds, 0),
    coalesce(v_wo.total_timer_minutes, 0) * 60
  );

  if p_action = 'play' then
    if v_new_status <> 'idle' then
      raise exception 'Timer can only start from idle' using errcode = '55000';
    end if;
    v_new_status := 'running';
    v_new_start := v_now;
    v_summary := 'Temporizador de trabajo iniciado';
  elsif p_action = 'pause' then
    if v_new_status <> 'running' or v_new_start is null then
      raise exception 'Timer can only pause while running' using errcode = '55000';
    end if;
    v_elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - v_new_start)))::integer);
    v_total_seconds := v_total_seconds + v_elapsed_seconds;
    v_new_status := 'paused';
    v_new_start := null;
    v_summary := 'Trabajo pausado: ' || v_pause_reason;
  elsif p_action = 'resume' then
    if v_new_status <> 'paused' then
      raise exception 'Timer can only resume from paused' using errcode = '55000';
    end if;
    v_new_status := 'running';
    v_new_start := v_now;
    v_summary := 'Temporizador de trabajo reanudado';
  elsif p_action = 'terminate' then
    if v_new_status not in ('running', 'paused') then
      raise exception 'Timer can only terminate while running or paused' using errcode = '55000';
    end if;
    if v_new_status = 'running' and v_new_start is not null then
      v_elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - v_new_start)))::integer);
      v_total_seconds := v_total_seconds + v_elapsed_seconds;
    end if;
    v_new_status := 'idle';
    v_new_start := null;
    v_summary := 'Temporizador de trabajo finalizado';
  end if;

  v_total_minutes := floor(v_total_seconds::numeric / 60)::integer;

  update public.maintenance_work_orders
     set timer_status = v_new_status,
         timer_start_time = v_new_start,
         total_timer_seconds = v_total_seconds,
         total_timer_minutes = v_total_minutes,
         actual_duration_hours = v_total_seconds::numeric / 3600,
         updated_at = v_now
   where id = p_work_order_id
     and organization_id = p_organization_id;

  insert into public.work_order_events (
    organization_id,
    work_order_id,
    canonical_asset_id,
    event_type,
    event_at,
    actor_id,
    actor_name,
    source_table,
    source_record_id,
    summary,
    payload
  ) values (
    p_organization_id,
    p_work_order_id,
    v_wo.canonical_asset_id,
    'timer_' || p_action,
    v_now,
    p_actor_id,
    nullif(trim(coalesce(p_actor_name, '')), ''),
    'public.maintenance_work_orders',
    p_work_order_id::text,
    v_summary,
    jsonb_build_object(
      'action', p_action,
      'previous_status', coalesce(v_wo.timer_status, 'idle'),
      'new_status', v_new_status,
      'elapsed_seconds', v_elapsed_seconds,
      'total_seconds', v_total_seconds,
      'elapsed_minutes', floor(v_elapsed_seconds::numeric / 60)::integer,
      'total_minutes', v_total_minutes,
      'notes', v_pause_reason
    )
  );

  return jsonb_build_object(
    'ok', true,
    'action', p_action,
    'timer_status', v_new_status,
    'timer_start_time', v_new_start,
    'total_seconds', v_total_seconds,
    'total_minutes', v_total_minutes,
    'total_hours', round((v_total_seconds::numeric / 3600), 3)
  );
end;
$function$
;


CREATE OR REPLACE FUNCTION public.switch_work_order_timer(p_organization_id uuid, p_from_work_order_id uuid, p_to_work_order_id uuid, p_actor_id uuid DEFAULT NULL::uuid, p_actor_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_from public.maintenance_work_orders%rowtype;
  v_to public.maintenance_work_orders%rowtype;
  v_now timestamptz;
  v_notes text := nullif(trim(coalesce(p_notes, '')), '');
  v_from_elapsed integer := 0;
  v_from_total integer := 0;
  v_to_total integer := 0;
  v_to_event text;
begin
  if p_from_work_order_id = p_to_work_order_id then
    raise exception 'La OT de origen y destino deben ser distintas.' using errcode = '22023';
  end if;
  if v_notes is null or length(v_notes) < 5 then
    raise exception 'Debes indicar por qué cambias de orden de trabajo.' using errcode = '22023';
  end if;

  -- Lock in deterministic UUID order to avoid cross-tab deadlocks.
  perform 1
  from public.maintenance_work_orders
  where organization_id = p_organization_id
    and id in (p_from_work_order_id, p_to_work_order_id)
  order by id
  for update;

  select * into v_from
  from public.maintenance_work_orders
  where organization_id = p_organization_id
    and id = p_from_work_order_id;

  select * into v_to
  from public.maintenance_work_orders
  where organization_id = p_organization_id
    and id = p_to_work_order_id;

  if v_from.id is null or v_to.id is null then
    raise exception 'Work order not found' using errcode = 'P0002';
  end if;
  IF v_from.created_by IS NULL OR v_to.created_by IS NULL
     OR lower(coalesce(v_from.status,'')) NOT IN ('open','assigned','pending','planned','in_progress','paused')
     OR lower(coalesce(v_to.status,'')) NOT IN ('open','assigned','pending','planned','in_progress','paused') THEN
    RAISE EXCEPTION 'TIMER_ORDER_NOT_ACTIVE' USING ERRCODE='55000';
  END IF;
  PERFORM public.motil_validate_timer_actor_v1(p_organization_id,v_from.id,p_actor_id);
  PERFORM public.motil_validate_timer_actor_v1(p_organization_id,v_to.id,p_actor_id);
  v_now:=clock_timestamp();
  if v_from.assigned_person_id is null
     or v_to.assigned_person_id is null
     or v_from.assigned_person_id <> v_to.assigned_person_id then
    raise exception 'Las dos OT deben pertenecer a la misma persona asignada.' using errcode = '55000';
  end if;
  if coalesce(v_from.timer_status, 'idle') <> 'running' or v_from.timer_start_time is null then
    raise exception 'La OT actual ya no está registrando tiempo. Actualiza la página.' using errcode = '55000';
  end if;
  IF v_from.timer_start_time>v_now OR v_now-v_from.timer_start_time>=interval '12 hours' THEN
    RAISE EXCEPTION 'TIMER_RECOVERY_REQUIRED' USING ERRCODE='55000';
  END IF;
  if lower(coalesce(v_to.status, '')) in ('completed','closed','cancelled','canceled') then
    raise exception 'No se puede iniciar una OT finalizada o cancelada.' using errcode = '55000';
  end if;

  -- Re-evaluate start-readiness from the locked target row so the decision and
  -- timer transition share the same transaction snapshot.
  if lower(coalesce(v_to.work_type, '')) <> 'general' and v_to.canonical_asset_id is null then
    raise exception 'La OT destino no está preparada: falta activo canónico.' using errcode = '55000';
  end if;
  if v_to.assigned_person_id is null then
    raise exception 'La OT destino no está preparada: falta responsable.' using errcode = '55000';
  end if;
  if lower(coalesce(v_to.work_type, '')) <> 'emergency' and v_to.scheduled_date is null then
    raise exception 'La OT destino no está preparada: falta fecha programada.' using errcode = '55000';
  end if;

  if coalesce(v_to.timer_status, 'idle') not in ('idle','paused') then
    raise exception 'La OT destino no está disponible para iniciar o reanudar.' using errcode = '55000';
  end if;

  v_from_total := greatest(coalesce(v_from.total_timer_seconds, 0), coalesce(v_from.total_timer_minutes, 0) * 60);
  v_from_elapsed := greatest(0, floor(extract(epoch from (v_now - v_from.timer_start_time)))::integer);
  v_from_total := v_from_total + v_from_elapsed;

  update public.maintenance_work_orders
  set timer_status = 'paused',
      timer_start_time = null,
      total_timer_seconds = v_from_total,
      total_timer_minutes = floor(v_from_total::numeric / 60)::integer,
      actual_duration_hours = v_from_total::numeric / 3600,
      updated_at = v_now
  where id = v_from.id
    and organization_id = p_organization_id;

  insert into public.work_order_events (
    organization_id, work_order_id, canonical_asset_id, event_type, event_at,
    actor_id, actor_name, source_table, source_record_id, summary, payload
  ) values (
    p_organization_id, v_from.id, v_from.canonical_asset_id, 'timer_pause', v_now,
    p_actor_id, nullif(trim(coalesce(p_actor_name, '')), ''),
    'public.maintenance_work_orders', v_from.id::text,
    'Trabajo pausado: ' || v_notes,
    jsonb_build_object(
      'action','pause','previous_status','running','new_status','paused',
      'elapsed_seconds',v_from_elapsed,'total_seconds',v_from_total,
      'elapsed_minutes',floor(v_from_elapsed::numeric / 60)::integer,
      'total_minutes',floor(v_from_total::numeric / 60)::integer,
      'notes',v_notes,'handoff_to_work_order_id',v_to.id
    )
  );

  v_to_total := greatest(coalesce(v_to.total_timer_seconds, 0), coalesce(v_to.total_timer_minutes, 0) * 60);
  v_to_event := case when coalesce(v_to.timer_status, 'idle') = 'paused' then 'timer_resume' else 'timer_play' end;

  update public.maintenance_work_orders
  set status = case
        when lower(coalesce(status,'')) in ('open','assigned','pending','planned') then 'in_progress'
        else status
      end,
      start_date = case
        when lower(coalesce(status,'')) in ('open','assigned','pending','planned') then coalesce(start_date, v_now at time zone 'utc')
        else start_date
      end,
      timer_status = 'running',
      timer_start_time = v_now,
      total_timer_seconds = v_to_total,
      total_timer_minutes = floor(v_to_total::numeric / 60)::integer,
      actual_duration_hours = v_to_total::numeric / 3600,
      updated_at = v_now
  where id = v_to.id
    and organization_id = p_organization_id;

  insert into public.work_order_events (
    organization_id, work_order_id, canonical_asset_id, event_type, event_at,
    actor_id, actor_name, source_table, source_record_id, summary, payload
  ) values (
    p_organization_id, v_to.id, v_to.canonical_asset_id, v_to_event, v_now,
    p_actor_id, nullif(trim(coalesce(p_actor_name, '')), ''),
    'public.maintenance_work_orders', v_to.id::text,
    case when v_to_event = 'timer_resume'
      then 'Temporizador de trabajo reanudado'
      else 'Temporizador de trabajo iniciado'
    end,
    jsonb_build_object(
      'action',case when v_to_event = 'timer_resume' then 'resume' else 'play' end,
      'previous_status',coalesce(v_to.timer_status,'idle'),
      'new_status','running','elapsed_seconds',0,'total_seconds',v_to_total,
      'elapsed_minutes',0,'total_minutes',floor(v_to_total::numeric / 60)::integer,
      'notes',null,'handoff_from_work_order_id',v_from.id
    )
  );

  return jsonb_build_object(
    'ok', true,
    'from_work_order_id', v_from.id,
    'to_work_order_id', v_to.id,
    'from_timer_status', 'paused',
    'to_timer_status', 'running',
    'switched_at', v_now
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.reconcile_stale_work_order_timer(p_organization_id uuid, p_work_order_id uuid, p_expected_start timestamp with time zone, p_stopped_at timestamp with time zone, p_actor_id uuid, p_actor_name text, p_notes text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_order public.maintenance_work_orders%rowtype;
  v_now timestamptz;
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
  PERFORM public.motil_validate_timer_actor_v1(p_organization_id,p_work_order_id,p_actor_id);
  v_now:=clock_timestamp();
  if v_order.created_by is null or v_order.assigned_person_id is null
     or lower(coalesce(v_order.status,'')) not in ('open','assigned','pending','planned','in_progress','paused')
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
CREATE OR REPLACE FUNCTION public.motil_timer_writer_preview_ready_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION public.motil_validate_timer_actor_v1(uuid,uuid,uuid),
 public.update_work_order_timer(uuid,uuid,text,uuid,text,text),
 public.switch_work_order_timer(uuid,uuid,uuid,uuid,text,text),
 public.reconcile_stale_work_order_timer(uuid,uuid,timestamptz,timestamptz,uuid,text,text),
 public.motil_timer_writer_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_validate_timer_actor_v1(uuid,uuid,uuid),
 public.update_work_order_timer(uuid,uuid,text,uuid,text,text),
 public.switch_work_order_timer(uuid,uuid,uuid,uuid,text,text),
 public.reconcile_stale_work_order_timer(uuid,uuid,timestamptz,timestamptz,uuid,text,text),
 public.motil_timer_writer_preview_ready_v1() TO service_role;
COMMIT;
