-- MB-10 REVIEW ONLY, exact live plan/runtime contracts with shared parent locking
-- and canonical actor parity. Existing functions remain unchanged until approved cutover.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_lock_execution_writer_v1(p_org uuid,p_ot uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $lock$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; people_ids uuid[];
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT * INTO p FROM public.profiles WHERE id=a AND organization_id=p_org AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF lower(coalesce(w.status,'')) NOT IN ('open','assigned','pending','planned','in_progress','paused') THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 SELECT array_agg(q.id) INTO people_ids FROM (SELECT pe.id FROM public.people pe
 WHERE pe.organization_id=p_org AND pe.employment_status='active' AND (pe.profile_id=a OR pe.profile_id IN(SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 IF NOT (coalesce(cardinality(people_ids)=1 AND people_ids[1]=w.assigned_person_id,false)
    OR (p.role IS DISTINCT FROM 'tecnico' AND (p.role IN ('admin','superadmin','super_admin') OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')))) THEN
   RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501';
 END IF;
 RETURN a;
END;$lock$;

CREATE OR REPLACE FUNCTION public.motil_complete_standard_plan_step_preview_v2(p_org uuid, p_work_order_id uuid, p_plan_step_id uuid, p_observation text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_actor uuid; v_org uuid; v_application uuid; v_id uuid; v_asset uuid;
begin
  v_actor := public.motil_lock_execution_writer_v1(p_org,p_work_order_id);
  select organization_id,canonical_asset_id into v_org,v_asset from public.maintenance_work_orders where id=p_work_order_id and organization_id=p_org for update;
  if not found then raise exception 'Orden no encontrada'; end if;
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
end $function$
;
CREATE OR REPLACE FUNCTION public.motil_record_runtime_evidence_preview_v2(p_org uuid, p_work_order_id uuid, p_meter_hours numeric DEFAULT NULL::numeric, p_recorded_at timestamp with time zone DEFAULT now(), p_unavailable_reason text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_wo public.maintenance_work_orders%rowtype; v_actor uuid; v_reading_id uuid; v_evidence_id uuid;
begin
  v_actor:=public.motil_lock_execution_writer_v1(p_org,p_work_order_id);
  select * into v_wo from public.maintenance_work_orders where id=p_work_order_id and organization_id=p_org for update;
  if not found then raise exception 'Orden no encontrada'; end if;
  if v_wo.canonical_asset_id is null then raise exception 'La orden no tiene activo canónico'; end if;

  if p_meter_hours is not null then
    if p_meter_hours < 0 OR p_meter_hours::text IN ('NaN','Infinity','-Infinity') then raise exception 'El horómetro no puede ser negativo'; end if;
    insert into public.asset_runtime_readings(organization_id,canonical_asset_id,meter_hours,recorded_at,source_type,source_reference,notes,recorded_by)
    values(v_wo.organization_id,v_wo.canonical_asset_id,p_meter_hours,coalesce(p_recorded_at,now()),'manual','work_order_close:'||p_work_order_id::text,p_notes,v_actor)
    returning id into v_reading_id;
    insert into public.work_order_runtime_evidence(organization_id,work_order_id,canonical_asset_id,evidence_status,runtime_reading_id,unavailable_reason,notes,recorded_by,recorded_at,updated_at)
    values(v_wo.organization_id,p_work_order_id,v_wo.canonical_asset_id,'meter_reading',v_reading_id,null,p_notes,v_actor,now(),now())
    on conflict (work_order_id) do update set canonical_asset_id=excluded.canonical_asset_id,evidence_status='meter_reading',runtime_reading_id=excluded.runtime_reading_id,unavailable_reason=null,notes=excluded.notes,recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at,updated_at=now()
    returning id into v_evidence_id;
  else
    if nullif(trim(coalesce(p_unavailable_reason,'')),'') is null then raise exception 'Indica por qué el horómetro no está disponible'; end if;
    insert into public.work_order_runtime_evidence(organization_id,work_order_id,canonical_asset_id,evidence_status,runtime_reading_id,unavailable_reason,notes,recorded_by,recorded_at,updated_at)
    values(v_wo.organization_id,p_work_order_id,v_wo.canonical_asset_id,'not_available',null,trim(p_unavailable_reason),p_notes,v_actor,now(),now())
    on conflict (work_order_id) do update set canonical_asset_id=excluded.canonical_asset_id,evidence_status='not_available',runtime_reading_id=null,unavailable_reason=excluded.unavailable_reason,notes=excluded.notes,recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at,updated_at=now()
    returning id into v_evidence_id;
  end if;
  insert into public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
  values(v_wo.organization_id,p_work_order_id,v_wo.canonical_asset_id,'runtime_evidence_recorded',v_actor,'work_order_runtime_evidence',v_evidence_id::text,'Evidencia de horómetro registrada para cierre',jsonb_build_object('status',case when v_reading_id is null then 'not_available' else 'meter_reading' end,'runtime_reading_id',v_reading_id));
  return v_evidence_id;
end $function$
;
REVOKE ALL ON FUNCTION public.motil_lock_execution_writer_v1(uuid,uuid),public.motil_complete_standard_plan_step_preview_v2(uuid,uuid,uuid,text),public.motil_record_runtime_evidence_preview_v2(uuid,uuid,numeric,timestamptz,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_lock_execution_writer_v1(uuid,uuid),public.motil_complete_standard_plan_step_preview_v2(uuid,uuid,uuid,text),public.motil_record_runtime_evidence_preview_v2(uuid,uuid,numeric,timestamptz,text,text) TO service_role;
COMMIT;
