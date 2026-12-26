-- Disposable fixture only: exact verified selected routine preimages, no records or credentials.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='postgres') THEN CREATE ROLE postgres NOLOGIN; END IF; END $$;
ALTER TABLE public.preventive_maintenance_schedules ADD COLUMN last_executed_date date, ADD COLUMN last_executed_meter numeric, ADD COLUMN current_meter_snapshot numeric, ADD COLUMN next_due_meter numeric;
CREATE TABLE public.maintenance_feedback_change_proposals(id uuid PRIMARY KEY,organization_id uuid,canonical_asset_id uuid,target_type text,target_record_id uuid,status text,proposed_payload jsonb,reason text,evidence_reference text,proposed_by uuid,proposed_at timestamptz,applied_by uuid,applied_at timestamptz,result_record_id uuid,before_snapshot jsonb,after_snapshot jsonb,updated_at timestamptz);
CREATE OR REPLACE FUNCTION public.create_work_order_from_schedule(p_schedule_id uuid, p_created_by uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical'
AS $function$
declare
  s public.preventive_maintenance_schedules%rowtype;
  v_id uuid;
  v_number text;
  v_canonical_asset_id uuid;
  v_auth_created_by uuid;
  v_plan_id uuid;
begin
  select * into s
  from public.preventive_maintenance_schedules
  where id = p_schedule_id
  for update;

  if not found then
    raise exception 'Plan preventivo no encontrado';
  end if;

  if not s.enabled then
    raise exception 'Plan preventivo inactivo';
  end if;

  v_canonical_asset_id := coalesce(s.canonical_asset_id, s.asset_id);

  if not exists (
    select 1
    from canonical.assets ca
    where ca.id = v_canonical_asset_id
      and ca.organization_id = s.organization_id
  ) then
    raise exception 'Plan sin activo canónico';
  end if;

  select a.plan_id
    into v_plan_id
  from public.maintenance_standard_job_plan_applications a
  join public.maintenance_standard_job_plans p
    on p.id = a.plan_id
   and p.organization_id = a.organization_id
  where a.organization_id = s.organization_id
    and a.preventive_schedule_id = s.id
    and a.status = 'active'
    and p.status = 'approved'
  order by a.applied_at desc, a.created_at desc, a.id desc
  limit 1;

  if s.generated_work_order_id is not null
     and exists (
       select 1
       from public.maintenance_work_orders
       where id = s.generated_work_order_id
         and organization_id = s.organization_id
         and status not in ('completed', 'closed', 'cancelled')
     ) then
    if v_plan_id is not null
       and not exists (
         select 1
         from public.maintenance_standard_job_plan_applications a
         where a.organization_id = s.organization_id
           and a.work_order_id = s.generated_work_order_id
           and a.status = 'active'
       ) then
      insert into public.maintenance_standard_job_plan_applications(
        organization_id,
        plan_id,
        work_order_id,
        status,
        applied_at,
        created_at
      ) values (
        s.organization_id,
        v_plan_id,
        s.generated_work_order_id,
        'active',
        now(),
        now()
      );
    end if;

    return s.generated_work_order_id;
  end if;

  v_auth_created_by := p_created_by;

  if v_auth_created_by is not null
     and not exists (select 1 from auth.users u where u.id = v_auth_created_by) then
    select u.id
      into v_auth_created_by
    from public.profiles p
    join auth.users u on lower(u.email) = lower(p.email)
    where p.id = p_created_by
      and p.organization_id = s.organization_id
    limit 1;
  end if;

  if v_auth_created_by is not null
     and not exists (select 1 from auth.users u where u.id = v_auth_created_by) then
    v_auth_created_by := null;
  end if;

  v_number := 'OT-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS');

  insert into public.maintenance_work_orders(
    organization_id,
    work_order_number,
    canonical_asset_id,
    title,
    description,
    work_type,
    status,
    priority,
    scheduled_date,
    planned_duration_hours,
    created_by,
    created_at,
    updated_at
  ) values (
    s.organization_id,
    v_number,
    v_canonical_asset_id,
    s.task_name,
    s.description,
    'preventive',
    'planned',
    coalesce(s.priority, 'medium'),
    coalesce(s.next_scheduled_date, current_date),
    s.estimated_duration_hours,
    v_auth_created_by,
    now(),
    now()
  ) returning id into v_id;

  if v_plan_id is not null then
    insert into public.maintenance_standard_job_plan_applications(
      organization_id,
      plan_id,
      work_order_id,
      status,
      applied_at,
      created_at
    ) values (
      s.organization_id,
      v_plan_id,
      v_id,
      'active',
      now(),
      now()
    );
  end if;

  update public.preventive_maintenance_schedules
  set canonical_asset_id = v_canonical_asset_id,
      generated_work_order_id = v_id,
      last_generated_at = now(),
      updated_at = now()
  where id = p_schedule_id;

  insert into public.work_order_events(
    organization_id,
    work_order_id,
    canonical_asset_id,
    event_type,
    actor_id,
    source_table,
    source_record_id,
    summary,
    payload
  ) values (
    s.organization_id,
    v_id,
    v_canonical_asset_id,
    'created_from_schedule',
    p_created_by,
    'preventive_maintenance_schedules',
    p_schedule_id::text,
    'OT generada desde plan preventivo',
    jsonb_build_object('schedule_id', p_schedule_id, 'standard_plan_id', v_plan_id)
  );

  return v_id;
end;
$function$;
ALTER FUNCTION public.create_work_order_from_schedule(uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_work_order_from_schedule(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_work_order_from_schedule(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.plan_due_hour_preventive_work_order_v1(p_schedule_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_actor uuid; v_org uuid; v_status text; v_wo uuid;
begin
  v_actor := public.current_application_user_id();
  select organization_id, hour_status into v_org, v_status
  from public.preventive_maintenance_hour_status_v1
  where schedule_id=p_schedule_id;
  if not found then raise exception 'Pauta horaria no encontrada'; end if;
  if not exists(select 1 from public.user_roles where user_id=v_actor and organization_id=v_org) then raise exception 'Sin permisos'; end if;
  if v_status <> 'overdue' then raise exception 'La pauta no está vencida según el horómetro disponible'; end if;
  v_wo := public.create_work_order_from_schedule(p_schedule_id, v_actor);
  return v_wo;
end $function$;
ALTER FUNCTION public.plan_due_hour_preventive_work_order_v1(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.plan_due_hour_preventive_work_order_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.plan_due_hour_preventive_work_order_v1(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.propose_standard_job_plan_from_schedule_v1(p_schedule_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_actor uuid; v_s public.preventive_maintenance_schedules%rowtype; v_plan uuid; v_code text;
begin
  v_actor := public.current_application_user_id();
  select * into v_s from public.preventive_maintenance_schedules where id=p_schedule_id;
  if not found then raise exception 'Pauta preventiva no encontrada'; end if;
  if not exists(select 1 from public.user_roles where user_id=v_actor and organization_id=v_s.organization_id) then raise exception 'Sin permisos'; end if;
  select a.plan_id into v_plan from public.maintenance_standard_job_plan_applications a join public.maintenance_standard_job_plans p on p.id=a.plan_id where a.organization_id=v_s.organization_id and a.preventive_schedule_id=v_s.id and p.status in ('proposed','approved') order by a.created_at desc limit 1;
  if v_plan is not null then return v_plan; end if;
  v_code := 'SJP-' || upper(substr(replace(v_s.id::text,'-',''),1,10));
  insert into public.maintenance_standard_job_plans(organization_id,plan_code,name,work_type,canonical_asset_id,status,estimated_duration_hours,reason,evidence_reference,proposed_by,proposed_at,created_at,updated_at)
  values(v_s.organization_id,v_code,v_s.task_name,'preventive',coalesce(v_s.canonical_asset_id,v_s.asset_id),'proposed',v_s.estimated_duration_hours,'Propuesto desde pauta preventiva existente',v_s.source_reference,v_actor,now(),now(),now()) returning id into v_plan;
  insert into public.maintenance_standard_job_plan_applications(organization_id,plan_id,preventive_schedule_id,status,applied_by,applied_at,created_at)
  values(v_s.organization_id,v_plan,v_s.id,'inactive',v_actor,now(),now());
  return v_plan;
end $function$;
ALTER FUNCTION public.propose_standard_job_plan_from_schedule_v1(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.propose_standard_job_plan_from_schedule_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.propose_standard_job_plan_from_schedule_v1(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.advance_hour_schedule_on_work_order_close_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_schedule public.preventive_maintenance_schedules%rowtype; v_evidence record; v_meter numeric;
begin
  if new.status <> 'completed' or old.status='completed' then return new; end if;
  select * into v_schedule from public.preventive_maintenance_schedules
  where generated_work_order_id=new.id and enabled=true and coalesce(frequency_hours,0)>0
  for update;
  if not found then return new; end if;
  select re.evidence_status,re.runtime_reading_id,rr.meter_hours
    into v_evidence
  from public.work_order_runtime_evidence re
  left join public.asset_runtime_readings rr on rr.id=re.runtime_reading_id and rr.organization_id=re.organization_id and rr.canonical_asset_id=re.canonical_asset_id
  where re.organization_id=new.organization_id and re.work_order_id=new.id;
  if not found or v_evidence.evidence_status <> 'meter_reading' or v_evidence.runtime_reading_id is null or v_evidence.meter_hours is null then
    raise exception 'La OT preventiva por horas requiere una lectura real de horómetro antes de cerrar';
  end if;
  v_meter := v_evidence.meter_hours;
  update public.preventive_maintenance_schedules
     set last_executed_date=current_date,
         last_executed_meter=v_meter,
         current_meter_snapshot=v_meter,
         next_due_meter=v_meter+frequency_hours,
         generated_work_order_id=null,
         updated_at=now()
   where id=v_schedule.id;
  insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
  values(new.organization_id,new.id,new.canonical_asset_id,'preventive_hour_cycle_advanced',public.current_application_user_id(),'preventive_maintenance_schedules',v_schedule.id::text,'Pauta preventiva horaria avanzó después del cierre con horómetro real',jsonb_build_object('closing_meter',v_meter,'frequency_hours',v_schedule.frequency_hours,'previous_due_meter',v_schedule.next_due_meter,'next_due_meter',v_meter+v_schedule.frequency_hours));
  return new;
end $function$;
ALTER FUNCTION public.advance_hour_schedule_on_work_order_close_v1() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.advance_hour_schedule_on_work_order_close_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.advance_hour_schedule_on_work_order_close_v1() TO service_role;
CREATE OR REPLACE FUNCTION public.apply_maintenance_feedback_change(p_proposal_id uuid, p_organization_id uuid, p_actor uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical'
AS $function$
declare
  p public.maintenance_feedback_change_proposals%rowtype;
  current_row jsonb;
  result_row jsonb;
  new_id uuid;
  payload jsonb;
begin
  select * into p from public.maintenance_feedback_change_proposals
  where id = p_proposal_id and organization_id = p_organization_id
  for update;
  if not found then raise exception 'proposal_not_found'; end if;
  if p.status <> 'approved' then raise exception 'proposal_not_approved'; end if;
  payload := coalesce(p.proposed_payload, '{}'::jsonb);

  if p.target_type = 'strategy' then
    select to_jsonb(s) into current_row from public.maintenance_asset_strategies s
      where s.organization_id=p_organization_id and s.canonical_asset_id=p.canonical_asset_id and s.status='approved'
      order by s.approved_at desc nulls last, s.updated_at desc limit 1 for update;
    update public.maintenance_asset_strategies set status='inactive', updated_at=now()
      where organization_id=p_organization_id and canonical_asset_id=p.canonical_asset_id and status in ('approved','proposed');
    insert into public.maintenance_asset_strategies(organization_id,canonical_asset_id,criticality_level,maintenance_strategy,status,reason,evidence_reference,proposed_by,proposed_at,approved_by,approved_at,updated_at)
      values(p_organization_id,p.canonical_asset_id,payload->>'criticalityLevel',payload->>'maintenanceStrategy','approved',p.reason,p.evidence_reference,p.proposed_by,p.proposed_at,p_actor,now(),now())
      returning id,to_jsonb(maintenance_asset_strategies.*) into new_id,result_row;
  elsif p.target_type = 'lifecycle' then
    select to_jsonb(l) into current_row from public.maintenance_asset_lifecycle_decisions l
      where l.organization_id=p_organization_id and l.canonical_asset_id=p.canonical_asset_id and l.status='approved'
      order by l.approved_at desc nulls last, l.updated_at desc limit 1 for update;
    update public.maintenance_asset_lifecycle_decisions set status='inactive', updated_at=now()
      where organization_id=p_organization_id and canonical_asset_id=p.canonical_asset_id and status in ('approved','proposed');
    insert into public.maintenance_asset_lifecycle_decisions(organization_id,canonical_asset_id,decision_type,status,reason,evidence_reference,target_date,proposed_by,proposed_at,approved_by,approved_at,updated_at)
      values(p_organization_id,p.canonical_asset_id,payload->>'decisionType','approved',p.reason,p.evidence_reference,nullif(payload->>'targetDate','')::date,p.proposed_by,p.proposed_at,p_actor,now(),now())
      returning id,to_jsonb(maintenance_asset_lifecycle_decisions.*) into new_id,result_row;
  elsif p.target_type = 'preventive' then
    select to_jsonb(pm) into current_row from public.preventive_maintenance_schedules pm
      where pm.id=p.target_record_id and pm.organization_id=p_organization_id and pm.canonical_asset_id=p.canonical_asset_id and coalesce(pm.enabled,true)=true
      for update;
    if current_row is null then raise exception 'preventive_target_invalid'; end if;
    update public.preventive_maintenance_schedules
      set frequency_days=case when payload ? 'frequencyDays' then nullif(payload->>'frequencyDays','')::integer else frequency_days end,
          frequency_hours=case when payload ? 'frequencyHours' then nullif(payload->>'frequencyHours','')::numeric else frequency_hours end,
          updated_at=now()
      where id=p.target_record_id and organization_id=p_organization_id
      returning id,to_jsonb(preventive_maintenance_schedules.*) into new_id,result_row;
  else
    raise exception 'unsupported_target_type';
  end if;

  update public.maintenance_feedback_change_proposals
    set status='applied', applied_by=p_actor, applied_at=now(), result_record_id=new_id,
        before_snapshot=current_row, after_snapshot=result_row, updated_at=now()
    where id=p.id;
  return new_id;
end;
$function$;
ALTER FUNCTION public.apply_maintenance_feedback_change(uuid,uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.apply_maintenance_feedback_change(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_maintenance_feedback_change(uuid,uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.complete_work_order_standard_plan_step_v1(p_work_order_id uuid, p_plan_step_id uuid, p_observation text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_actor uuid; v_org uuid; v_application uuid; v_id uuid; v_asset uuid;
begin
  v_actor := public.current_application_user_id();
  select organization_id,canonical_asset_id into v_org,v_asset from public.maintenance_work_orders where id=p_work_order_id;
  if not found then raise exception 'Orden no encontrada'; end if;
  if not exists(select 1 from public.user_roles where user_id=v_actor and organization_id=v_org) then raise exception 'Sin permisos'; end if;
  select a.id into v_application
  from public.maintenance_standard_job_plan_applications a
  join public.maintenance_standard_job_plans p on p.id=a.plan_id and p.organization_id=a.organization_id
  join public.maintenance_standard_job_plan_steps s on s.plan_id=p.id and s.organization_id=a.organization_id
  where a.organization_id=v_org and a.work_order_id=p_work_order_id and a.status='active' and p.status='approved' and s.id=p_plan_step_id
  limit 1;
  if v_application is null then raise exception 'El paso no pertenece al plan estándar activo de esta OT'; end if;
  insert into public.work_order_standard_plan_step_executions(organization_id,work_order_id,plan_application_id,plan_step_id,status,observation,completed_by,completed_at)
  values(v_org,p_work_order_id,v_application,p_plan_step_id,'completed',nullif(trim(coalesce(p_observation,'')),''),v_actor,now())
  on conflict(plan_application_id,plan_step_id) do update set observation=excluded.observation,completed_by=excluded.completed_by,completed_at=excluded.completed_at
  returning id into v_id;
  insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
  values(v_org,p_work_order_id,v_asset,'standard_plan_step_completed',v_actor,'maintenance_standard_job_plan_steps',p_plan_step_id::text,'Paso de plan estándar realizado',jsonb_build_object('plan_step_id',p_plan_step_id,'observation',nullif(trim(coalesce(p_observation,'')),''),'completed_at',now()));
  return v_id;
end $function$;
ALTER FUNCTION public.complete_work_order_standard_plan_step_v1(uuid,uuid,text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.complete_work_order_standard_plan_step_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_work_order_standard_plan_step_v1(uuid,uuid,text) TO service_role;
GRANT USAGE ON SCHEMA public,canonical TO postgres;
GRANT SELECT,UPDATE ON public.preventive_maintenance_schedules TO postgres;
GRANT SELECT ON public.work_order_runtime_evidence,public.asset_runtime_readings TO postgres;
GRANT INSERT ON public.work_order_events TO postgres;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO postgres;
CREATE TRIGGER trg_advance_hour_schedule_on_work_order_close_v1 BEFORE UPDATE OF status ON public.maintenance_work_orders FOR EACH ROW EXECUTE FUNCTION public.advance_hour_schedule_on_work_order_close_v1();

GRANT UPDATE(title) ON public.maintenance_standard_job_plan_steps TO service_role;
GRANT UPDATE(enabled) ON public.preventive_maintenance_schedules TO authenticated;
