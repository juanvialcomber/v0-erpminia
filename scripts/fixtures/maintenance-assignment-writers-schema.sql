-- MB14 fixture-only extension on existing MB13 lifecycle schema.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE public.maintenance_work_orders ADD COLUMN IF NOT EXISTS work_order_number text;
ALTER TABLE public.maintenance_work_orders ALTER COLUMN timer_status SET DEFAULT 'idle';
ALTER TABLE public.maintenance_work_orders ALTER COLUMN total_timer_seconds SET DEFAULT 0;
ALTER TABLE public.maintenance_work_orders ALTER COLUMN total_timer_minutes SET DEFAULT 0;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.canonical_assets_current(id uuid PRIMARY KEY,organization_id uuid,location text,is_active boolean);
CREATE TABLE IF NOT EXISTS public.operational_maintenance_reviews(id uuid PRIMARY KEY,organization_id uuid,source_report_id uuid,canonical_asset_id uuid,review_reason text,status text,linked_work_order_id uuid,reviewed_by uuid,reviewed_at timestamptz,updated_at timestamptz);
CREATE TABLE IF NOT EXISTS public.maintenance_resource_windows(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,organization_id uuid,resource_type text,resource_id uuid,start_date date,end_date date,availability text,reason text,created_by uuid,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
GRANT SELECT,INSERT,UPDATE ON public.maintenance_resource_windows TO service_role;
CREATE OR REPLACE FUNCTION public.create_work_order_from_operational_review(p_organization_id uuid, p_review_id uuid, p_created_by uuid, p_title text, p_work_type text DEFAULT NULL::text, p_priority text DEFAULT NULL::text, p_scheduled_date date DEFAULT NULL::date, p_description text DEFAULT NULL::text)
 RETURNS TABLE(work_order_id uuid, work_order_number text, canonical_asset_id uuid, work_order_status text, review_status text, source_report_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $function$
declare
  v_review public.operational_maintenance_reviews%rowtype;
  v_work_order public.maintenance_work_orders%rowtype;
  v_number text;
  v_description text;
begin
  select * into v_review
  from public.operational_maintenance_reviews
  where id = p_review_id and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'operational_review_not_found';
  end if;

  if v_review.linked_work_order_id is not null then
    select * into v_work_order
    from public.maintenance_work_orders
    where id = v_review.linked_work_order_id;

    return query
    select v_work_order.id, v_work_order.work_order_number, v_work_order.canonical_asset_id,
           v_work_order.status, v_review.status, v_review.source_report_id;
    return;
  end if;

  if v_review.status not in ('accepted', 'pending') then
    raise exception 'operational_review_must_be_accepted';
  end if;

  if v_review.status = 'pending' and v_review.review_reason <> 'out_of_service' then
    raise exception 'operational_review_must_be_accepted';
  end if;

  if nullif(trim(p_title), '') is null then
    raise exception 'work_order_title_required';
  end if;

  v_number := 'OT-DRILL-' || to_char(current_date, 'YYYYMMDD') || '-' || upper(substr(replace(v_review.id::text, '-', ''), 1, 8));
  v_description := concat_ws(E'\n',
    nullif(trim(p_description), ''),
    'Origen: revisión operacional de Sondaje (' || v_review.review_reason || ').',
    'Evidencia: production_drilling_source_reports:' || v_review.source_report_id::text || '.'
  );

  insert into public.maintenance_work_orders (
    organization_id, work_order_number, asset_id, canonical_asset_id, title, description,
    work_type, status, priority, scheduled_date, created_by
  ) values (
    p_organization_id, v_number, v_review.canonical_asset_id, v_review.canonical_asset_id,
    left(trim(p_title), 180), v_description, coalesce(nullif(trim(p_work_type), ''), 'corrective'), 'pending',
    coalesce(nullif(trim(p_priority), ''), 'critical'), p_scheduled_date, p_created_by
  )
  returning * into v_work_order;

  update public.operational_maintenance_reviews
  set status = 'work_order_created',
      linked_work_order_id = v_work_order.id,
      reviewed_by = p_created_by,
      reviewed_at = now(),
      updated_at = now()
  where id = v_review.id;

  return query
  select v_work_order.id, v_work_order.work_order_number, v_work_order.canonical_asset_id,
         v_work_order.status, 'work_order_created'::text, v_review.source_report_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.fixture_assignment_expected(p_ot uuid) RETURNS jsonb LANGUAGE sql STABLE AS $fn$
 SELECT jsonb_build_object('status',status,'updated_at',updated_at,'assigned_person_id',assigned_person_id,'timer_status',timer_status,'support_people',support_people,'workshop_site',workshop_site)
 FROM public.maintenance_work_orders WHERE id=p_ot
$fn$;
CREATE OR REPLACE FUNCTION public.fixture_assignment_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $test$
BEGIN
 IF current_setting('mb14.fail_assignment',true)='on' AND NEW.event_type='person_assigned' THEN
  RAISE EXCEPTION 'fixture assignment audit failure' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END;$test$;
CREATE TRIGGER fixture_assignment_audit_fail BEFORE INSERT ON public.work_order_events FOR EACH ROW EXECUTE FUNCTION public.fixture_assignment_audit_fail();
