-- Synthetic local baseline: exact observed legacy definitions only; never execute old RPCs.
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='postgres') THEN CREATE ROLE postgres; END IF; END $$;
CREATE OR REPLACE FUNCTION public.add_standard_job_plan_step_v1(p_plan_id uuid, p_title text, p_instructions text DEFAULT NULL::text, p_control_requirement text DEFAULT NULL::text, p_estimated_minutes numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_actor uuid; v_org uuid; v_status text; v_id uuid; v_seq integer;
begin
  v_actor := public.current_application_user_id();
  select organization_id,status into v_org,v_status from public.maintenance_standard_job_plans where id=p_plan_id for update;
  if not found then raise exception 'Plan estándar no encontrado'; end if;
  if not exists(select 1 from public.user_roles where user_id=v_actor and organization_id=v_org) then raise exception 'Sin permisos'; end if;
  if v_status<>'proposed' then raise exception 'Sólo se editan planes propuestos'; end if;
  if nullif(trim(coalesce(p_title,'')),'') is null then raise exception 'El paso requiere título'; end if;
  select coalesce(max(sequence_no),0)+1 into v_seq from public.maintenance_standard_job_plan_steps where plan_id=p_plan_id;
  insert into public.maintenance_standard_job_plan_steps(organization_id,plan_id,sequence_no,title,instructions,control_requirement,estimated_minutes,created_at)
  values(v_org,p_plan_id,v_seq,trim(p_title),nullif(trim(coalesce(p_instructions,'')),''),nullif(trim(coalesce(p_control_requirement,'')),''),p_estimated_minutes,now()) returning id into v_id;
  return v_id;
end $function$;
CREATE OR REPLACE FUNCTION public.approve_standard_job_plan_v1(p_plan_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_actor uuid; v_org uuid; v_status text;
begin
  v_actor := public.current_application_user_id();
  select organization_id,status into v_org,v_status from public.maintenance_standard_job_plans where id=p_plan_id for update;
  if not found then raise exception 'Plan estándar no encontrado'; end if;
  if not exists(select 1 from public.user_roles where user_id=v_actor and organization_id=v_org) then raise exception 'Sin permisos'; end if;
  if v_status<>'proposed' then raise exception 'El plan no está propuesto'; end if;
  if not exists(select 1 from public.maintenance_standard_job_plan_steps where plan_id=p_plan_id) then raise exception 'Agrega al menos un paso antes de aprobar'; end if;
  update public.maintenance_standard_job_plans set status='approved',approved_by=v_actor,approved_at=now(),updated_at=now() where id=p_plan_id;
  update public.maintenance_standard_job_plan_applications set status='active' where organization_id=v_org and plan_id=p_plan_id and preventive_schedule_id is not null;
  return p_plan_id;
end $function$;

ALTER FUNCTION public.add_standard_job_plan_step_v1(uuid,text,text,text,numeric) OWNER TO postgres;
ALTER FUNCTION public.approve_standard_job_plan_v1(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.add_standard_job_plan_step_v1(uuid,text,text,text,numeric),public.approve_standard_job_plan_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.add_standard_job_plan_step_v1(uuid,text,text,text,numeric),public.approve_standard_job_plan_v1(uuid) TO service_role;

