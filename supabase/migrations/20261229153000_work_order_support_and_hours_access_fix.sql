-- Unify support-people and labor-hours write permission for open work orders:
-- assigned mechanic, jefe_mantencion/admin, maintenance planning/department chiefs, and
-- workshop heads for unclassified or matching-site OTs. Previously UI only showed the form
-- to 3 workshop-head cargos while RPC/route denied non-assigned technicians (jefes de taller
-- have profiles.role = 'tecnico'), producing zero support_people rows in production.
create or replace function public.motil_can_manage_work_order_support_v1(p_org uuid,p_ot uuid,p_actor uuid)
returns boolean language sql stable security invoker set search_path=public,pg_temp as $can$
  select coalesce(p_org is not null and p_ot is not null and p_actor is not null and exists(
    select 1
    from public.maintenance_work_orders w
    join public.profiles pr on pr.id=p_actor and pr.organization_id=p_org and lower(coalesce(pr.status,'active'))='active'
    left join public.cargos c on c.id=pr.cargo_id
    where w.organization_id=p_org and w.id=p_ot and w.created_by is not null
      and lower(coalesce(w.status,'')) in ('open','assigned','pending','planned','in_progress','paused')
      and (
        w.assigned_person_id in (
          select pe.id from public.people pe where pe.organization_id=p_org and pe.employment_status='active'
          and (pe.profile_id=p_actor or pe.profile_id in (
            select l.profile_id from public.auth_profile_identity_links l where l.auth_user_id=p_actor))
          limit 1
        )
        or pr.role in ('admin','superadmin','super_admin')
        or exists(select 1 from public.user_roles ur where ur.organization_id=p_org and ur.user_id=pr.id and ur.role='jefe_mantencion')
        or (
          exists(select 1 from public.role_matrix rm where rm.cargo_id=pr.cargo_id and rm.module_key='mant_operaciones' and rm.access_level='ED')
          and (
            lower(btrim(coalesce(c.name,''))) in ('jefe departamento de mantenimiento','jefe de planificación')
            or (
              lower(btrim(coalesce(c.name,''))) in ('jefe de taller mina don jaime','jefe de taller mina san pedro','jefe de taller mina peumo')
              and (w.workshop_site is null or lower(btrim(w.workshop_site)) = case lower(btrim(c.name))
                when 'jefe de taller mina don jaime' then 'don jaime'
                when 'jefe de taller mina san pedro' then 'san pedro'
                else 'peumo' end)
            )
          )
        )
      )
  ), false);
$can$;

revoke all on function public.motil_can_manage_work_order_support_v1(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.motil_can_manage_work_order_support_v1(uuid,uuid,uuid) to service_role;

create or replace function public.motil_change_work_order_support_preview_v2(
 p_org uuid,p_ot uuid,p_action text,p_person uuid,p_hours text DEFAULT NULL
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $support$
DECLARE a uuid; w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; pe public.people%ROWTYPE; roster jsonb; existing jsonb; next_roster jsonb; hrs numeric; cargo text; site text; title text; match_sites text[]; prior_hours numeric;
BEGIN
 a:=public.current_application_user_id();
 IF a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT public.motil_can_manage_work_order_support_v1(p_org,p_ot,a) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE organization_id=p_org AND id=a FOR SHARE;
 IF p_action IS NULL OR p_action NOT IN ('add_support','remove_support','set_support_hours') OR p_person IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 roster:=w.support_people;
 -- Preserve legacy facts: malformed or duplicate entries are review blockers,
 -- never normalized away by a new support action.
 IF jsonb_typeof(roster) IS DISTINCT FROM 'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(roster) r WHERE jsonb_typeof(r) IS DISTINCT FROM 'object' OR coalesce(r->>'person_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' OR nullif(btrim(r->>'full_name'),'') IS NULL OR (r?'worked_hours' AND (jsonb_typeof(r->'worked_hours') IS DISTINCT FROM 'number' OR (r->>'worked_hours') !~ '^\d{1,4}(\.\d{1,2})?$'))) OR
    (SELECT count(*) FROM jsonb_array_elements(roster))<>(SELECT count(DISTINCT lower(r->>'person_id')) FROM jsonb_array_elements(roster) r)
 THEN RAISE EXCEPTION 'SUPPORT_ROSTER_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(roster) r WHERE r?'worked_hours' AND ((r->>'worked_hours')::numeric<=0 OR (r->>'worked_hours')::numeric>1000)) THEN RAISE EXCEPTION 'SUPPORT_ROSTER_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
 SELECT r INTO existing FROM jsonb_array_elements(roster) r WHERE lower(r->>'person_id')=p_person::text;
 IF existing?'worked_hours' THEN prior_hours:=(existing->>'worked_hours')::numeric; END IF;
 IF p_hours IS NOT NULL THEN
   IF replace(btrim(p_hours),',','.') !~ '^\d{1,4}(\.\d{1,2})?$' THEN RAISE EXCEPTION 'SUPPORT_HOURS_INVALID' USING ERRCODE='22023'; END IF;
   hrs:=replace(btrim(p_hours),',','.')::numeric;
   IF hrs<=0 OR hrs>1000 THEN RAISE EXCEPTION 'SUPPORT_HOURS_INVALID' USING ERRCODE='22023'; END IF;
 END IF;
 IF (p_action='set_support_hours' OR p_hours IS NOT NULL) AND EXISTS(SELECT 1 FROM public.work_order_labor_entries WHERE organization_id=p_org AND work_order_id=p_ot AND technician_id=p_person) THEN RAISE EXCEPTION 'SUPPORT_HAS_CANONICAL_LABOR' USING ERRCODE='55000'; END IF;
 IF p_action='remove_support' THEN
   IF prior_hours IS NOT NULL THEN RAISE EXCEPTION 'SUPPORT_HAS_RECORDED_HOURS' USING ERRCODE='55000'; END IF;
   IF existing IS NULL THEN RETURN roster; END IF;
   SELECT coalesce(jsonb_agg(r ORDER BY idx),'[]'::jsonb) INTO next_roster FROM jsonb_array_elements(roster) WITH ORDINALITY AS arr(r,idx) WHERE lower(r->>'person_id')<>p_person::text;
 ELSIF p_person=w.assigned_person_id THEN RAISE EXCEPTION 'SUPPORT_ASSIGNED_RESPONSIBLE' USING ERRCODE='22023';
 ELSIF p_action='set_support_hours' THEN
   IF existing IS NULL OR hrs IS NULL THEN RAISE EXCEPTION 'SUPPORT_HOURS_INVALID' USING ERRCODE='22023'; END IF;
   IF prior_hours IS NOT DISTINCT FROM hrs THEN RETURN roster; END IF;
   SELECT jsonb_agg(CASE WHEN lower(r->>'person_id')=p_person::text THEN r||jsonb_build_object('worked_hours',hrs) ELSE r END ORDER BY idx) INTO next_roster FROM jsonb_array_elements(roster) WITH ORDINALITY AS arr(r,idx);
 ELSE
   IF existing IS NOT NULL THEN
     IF hrs IS NOT NULL AND prior_hours IS DISTINCT FROM hrs THEN RAISE EXCEPTION 'SUPPORT_ALREADY_EXISTS' USING ERRCODE='22023'; END IF;
     RETURN roster;
   END IF;
   IF jsonb_array_length(roster)>=32 THEN RAISE EXCEPTION 'SUPPORT_LIMIT' USING ERRCODE='22023'; END IF;
   SELECT * INTO pe FROM public.people WHERE organization_id=p_org AND id=p_person AND employment_status='active' FOR SHARE;
   IF NOT FOUND OR nullif(btrim(pe.full_name),'') IS NULL THEN RAISE EXCEPTION 'LABOR_WORKER_INVALID' USING ERRCODE='22023'; END IF;
   SELECT lower(btrim(c.name)) INTO cargo FROM public.cargos c WHERE c.id=p.cargo_id;
   site:=CASE cargo WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
   title:=translate(lower(coalesce(pe.role_title,'')),'áéíóúü','aeiouu');
   IF site IS NOT NULL AND title ~ '(\mmina\M|\mmecanico\M|\mtaller\M)' THEN
     SELECT array_agg(m.site) INTO match_sites FROM (VALUES ('Don Jaime','\mdon\s+jaime\M'),('San Pedro','\msan\s+pedro\M'),('Peumo','\mpeumo\M')) m(site,pattern) WHERE title~m.pattern;
     IF coalesce(cardinality(match_sites),0)>1 OR (cardinality(match_sites)=1 AND match_sites[1]<>site) THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
   END IF;
   next_roster:=roster||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('person_id',p_person,'full_name',btrim(pe.full_name),'worked_hours',hrs)));
 END IF;
 UPDATE public.maintenance_work_orders SET support_people=next_roster,updated_at=clock_timestamp() AT TIME ZONE 'UTC' WHERE organization_id=p_org AND id=p_ot;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'work_order_updated',clock_timestamp(),a,'maintenance_work_orders',p_ot::text,
  CASE p_action WHEN 'add_support' THEN 'Apoyo agregado a la orden' WHEN 'remove_support' THEN 'Apoyo retirado de la orden' ELSE 'Horas del apoyo actualizadas' END,
  jsonb_build_object('changed_fields',jsonb_build_array('support_people'),'person_id',p_person,'operation',p_action,'worked_hours',hrs,'previous_worked_hours',prior_hours));
 RETURN next_roster;
END;$support$;
revoke all on function public.motil_change_work_order_support_preview_v2(uuid,uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.motil_change_work_order_support_preview_v2(uuid,uuid,text,uuid,text) to service_role;

create or replace function public.motil_add_work_order_labor_preview_v2(
  p_org uuid,p_ot uuid,p_worker uuid,p_hours numeric,p_hourly_cost numeric,p_notes text default null
) returns public.work_order_labor_entries language plpgsql security invoker set search_path=public,pg_temp as $labor$
DECLARE a uuid; w public.maintenance_work_orders%ROWTYPE; pe public.people%ROWTYPE; entry public.work_order_labor_entries%ROWTYPE; started timestamptz; ended timestamptz;
BEGIN
 a:=public.current_application_user_id();
 IF a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT public.motil_can_manage_work_order_support_v1(p_org,p_ot,a) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO pe FROM public.people WHERE id=p_worker AND organization_id=p_org AND employment_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LABOR_WORKER_INVALID' USING ERRCODE='22023'; END IF;
 IF w.canonical_asset_id IS NULL OR p_hours IS NULL OR p_hours<=0 OR p_hours::text IN ('NaN','Infinity','-Infinity') OR p_hourly_cost IS NULL OR p_hourly_cost<0 OR p_hourly_cost::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'FIELD_LABOR_INVALID' USING ERRCODE='22023'; END IF;
 ended:=clock_timestamp();
 started:=ended-make_interval(secs=>(p_hours*3600)::double precision);
 IF ended<=started OR NOT isfinite(ended) THEN RAISE EXCEPTION 'FIELD_LABOR_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.work_order_labor_entries(organization_id,work_order_id,canonical_asset_id,technician_id,technician_name,started_at,ended_at,hourly_cost,notes,created_by)
 VALUES(p_org,p_ot,w.canonical_asset_id,pe.id,pe.full_name,started,ended,p_hourly_cost,p_notes,a) RETURNING * INTO entry;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,actor_name,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'labor_added',started,a,pe.full_name,'work_order_labor_entries',entry.id::text,'Mano de obra registrada',jsonb_build_object('hours',entry.hours,'hourly_cost',p_hourly_cost,'total',entry.hours*p_hourly_cost));
 RETURN entry;
END;$labor$;
revoke all on function public.motil_add_work_order_labor_preview_v2(uuid,uuid,uuid,numeric,numeric,text) from public,anon,authenticated;
grant execute on function public.motil_add_work_order_labor_preview_v2(uuid,uuid,uuid,numeric,numeric,text) to service_role;
