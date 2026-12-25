-- MB15 disposable fixture: extends exact MB14 assignment base; deliberately synthetic, not a production dump.
ALTER TABLE public.maintenance_work_orders ADD COLUMN planned_duration_hours numeric, ADD COLUMN down_time_hours numeric, ADD COLUMN external_cost numeric DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN email text;
CREATE UNIQUE INDEX work_order_events_offline_note_unique ON public.work_order_events(organization_id,source_record_id) WHERE source_table='motil_offline_note' AND source_record_id IS NOT NULL;
CREATE TABLE canonical.assets(id uuid PRIMARY KEY,organization_id uuid NOT NULL,asset_code text NOT NULL,name text,is_active boolean,validation_status text,location text,source_hash text,UNIQUE(organization_id,asset_code));
CREATE VIEW public.maintenance_canonical_assets_v1 AS SELECT * FROM canonical.assets;
ALTER TABLE public.maintenance_work_orders ADD FOREIGN KEY(asset_id) REFERENCES canonical.assets(id), ADD FOREIGN KEY(canonical_asset_id) REFERENCES canonical.assets(id);
CREATE TABLE canonical.asset_identity_aliases(id uuid PRIMARY KEY,organization_id uuid,source_asset_id uuid REFERENCES canonical.assets(id),target_asset_id uuid REFERENCES canonical.assets(id),is_active boolean,evidence_rule text,approval_basis text,UNIQUE(organization_id,source_asset_id));
CREATE TABLE preventive_maintenance_schedules(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,asset_id uuid NOT NULL REFERENCES canonical.assets(id),canonical_asset_id uuid,task_name text NOT NULL,description text,frequency_hours numeric,frequency_days int,next_scheduled_date date,estimated_duration_hours numeric,priority text,enabled boolean,generated_work_order_id uuid REFERENCES maintenance_work_orders(id),last_generated_at timestamptz,updated_at timestamp,source_reference text);
CREATE TABLE preventive_maintenance_hour_status_v1(organization_id uuid,schedule_id uuid PRIMARY KEY,hour_status text);
ALTER TABLE public.maintenance_standard_job_plans ADD COLUMN plan_code text NOT NULL, ADD COLUMN canonical_asset_id uuid, ADD COLUMN name text NOT NULL, ADD COLUMN work_type text NOT NULL, ADD COLUMN asset_type text, ADD COLUMN estimated_duration_hours numeric, ADD COLUMN labor_people_required int, ADD COLUMN skill_requirement text, ADD COLUMN safety_controls text, ADD COLUMN required_document_reference text, ADD COLUMN reason text NOT NULL, ADD COLUMN evidence_reference text, ADD COLUMN proposed_by uuid, ADD COLUMN proposed_at timestamptz DEFAULT now(), ADD COLUMN approved_by uuid, ADD COLUMN approved_at timestamptz, ADD COLUMN created_at timestamptz DEFAULT now(), ADD COLUMN updated_at timestamptz DEFAULT now(), ADD UNIQUE(organization_id,plan_code);
ALTER TABLE public.maintenance_standard_job_plan_steps ADD COLUMN sequence_no int NOT NULL CHECK(sequence_no>0), ADD COLUMN title text NOT NULL, ADD COLUMN instructions text, ADD COLUMN control_requirement text, ADD COLUMN required_document_reference text, ADD COLUMN estimated_minutes numeric, ADD COLUMN created_at timestamptz DEFAULT now(), ADD UNIQUE(plan_id,sequence_no);
ALTER TABLE public.maintenance_standard_job_plan_applications ADD COLUMN preventive_schedule_id uuid REFERENCES preventive_maintenance_schedules(id), ADD COLUMN applied_by uuid, ADD COLUMN applied_at timestamptz DEFAULT now(), ADD COLUMN created_at timestamptz DEFAULT now(), ADD CHECK((work_order_id IS NULL)<>(preventive_schedule_id IS NULL));
CREATE TABLE canonical.products(id uuid PRIMARY KEY,organization_id uuid NOT NULL,product_code text NOT NULL,name text NOT NULL,is_active boolean,UNIQUE(organization_id,product_code));
CREATE TABLE public.equipment_technical_bom_lines(id uuid PRIMARY KEY,organization_id uuid NOT NULL,canonical_asset_id uuid NOT NULL,canonical_product_id uuid NOT NULL,status text NOT NULL);
CREATE UNIQUE INDEX active_schedule ON public.maintenance_standard_job_plan_applications(preventive_schedule_id) WHERE preventive_schedule_id IS NOT NULL AND status='active';
CREATE UNIQUE INDEX active_wo ON public.maintenance_standard_job_plan_applications(work_order_id) WHERE work_order_id IS NOT NULL AND status='active';
CREATE TABLE public.maintenance_standard_job_plan_materials(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,plan_id uuid NOT NULL REFERENCES maintenance_standard_job_plans(id),canonical_product_id uuid NOT NULL,bom_line_id uuid REFERENCES equipment_technical_bom_lines(id),quantity_required numeric NOT NULL CHECK(quantity_required>0),notes text,UNIQUE(plan_id,canonical_product_id));
CREATE TABLE public.canonical_inventory_current(id uuid PRIMARY KEY,organization_id uuid,quantity numeric,snapshot_date date,validation_status text);
CREATE TABLE public.work_order_material_requirements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,work_order_id uuid NOT NULL REFERENCES maintenance_work_orders(id),canonical_asset_id uuid,canonical_product_id uuid NOT NULL,quantity_required numeric NOT NULL,quantity_available numeric NOT NULL,quantity_shortage numeric,status text NOT NULL,notes text,created_by uuid,UNIQUE(work_order_id,canonical_product_id));
CREATE TABLE canonical.procurement_events(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.asset_renewal_execution_links(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.maintenance_campaign_dependencies(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,predecessor_work_order_id uuid REFERENCES public.maintenance_work_orders(id),successor_work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.maintenance_campaign_work_orders(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.maintenance_planning_decisions(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,linked_work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.motil_message_work_order_contexts(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.motil_operational_commitments(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,recovery_work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.operational_shift_handovers(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid);
CREATE TABLE public.os_handoff_constancias_v1(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.people_case_events(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.person_performance_evaluations(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.planning_weekly_work_items(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,linked_work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.procurement_intake_requests(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.telemetry_condition_events(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid);
CREATE TABLE public.tire_events(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.tire_work_order_actions(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.warehouse_consumption_vouchers(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.work_order_external_services(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.work_order_material_approval_installations(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
CREATE TABLE public.work_order_supply_needs(id uuid DEFAULT gen_random_uuid() PRIMARY KEY,work_order_id uuid REFERENCES public.maintenance_work_orders(id));
GRANT USAGE ON SCHEMA canonical TO service_role; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public,canonical TO service_role; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
CREATE OR REPLACE FUNCTION public.resolve_missing_work_order_asset_identity_v1(p_organization_id uuid, p_work_order_id uuid, p_canonical_asset_id uuid, p_actor_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $function$
declare
  v_work_order public.maintenance_work_orders%rowtype;
  v_asset record;
begin
  select *
  into v_work_order
  from public.maintenance_work_orders
  where id = p_work_order_id
    and organization_id = p_organization_id
  for update;

  if not found then
    raise exception 'work_order_not_found';
  end if;

  if lower(coalesce(v_work_order.status, '')) in ('completed','closed','cancelled','canceled') then
    raise exception 'work_order_terminal';
  end if;

  if v_work_order.canonical_asset_id is not null then
    if v_work_order.canonical_asset_id = p_canonical_asset_id then
      return jsonb_build_object(
        'work_order_id', v_work_order.id,
        'canonical_asset_id', v_work_order.canonical_asset_id,
        'existing', true
      );
    end if;
    raise exception 'work_order_asset_already_resolved';
  end if;

  select id, asset_code, name
  into v_asset
  from public.maintenance_canonical_assets_v1
  where organization_id = p_organization_id
    and id = p_canonical_asset_id
    and is_active = true
  limit 1;

  if v_asset.id is null then
    raise exception 'canonical_asset_not_found';
  end if;

  update public.maintenance_work_orders
  set canonical_asset_id = p_canonical_asset_id,
      updated_at = now()
  where id = p_work_order_id
    and organization_id = p_organization_id;

  insert into public.work_order_events (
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
    p_organization_id,
    p_work_order_id,
    p_canonical_asset_id,
    'asset_identity_resolved',
    p_actor_id,
    'maintenance_work_orders',
    p_work_order_id::text,
    'Identidad canónica del equipo vinculada a la OT',
    jsonb_build_object(
      'canonical_asset_id', p_canonical_asset_id,
      'asset_code', v_asset.asset_code,
      'asset_name', v_asset.name,
      'previous_canonical_asset_id', null
    )
  );

  return jsonb_build_object(
    'work_order_id', p_work_order_id,
    'canonical_asset_id', p_canonical_asset_id,
    'asset_code', v_asset.asset_code,
    'asset_name', v_asset.name,
    'existing', false
  );
end;
$function$
;
REVOKE ALL ON FUNCTION public.resolve_missing_work_order_asset_identity_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_missing_work_order_asset_identity_v1(uuid,uuid,uuid,uuid) TO service_role;
CREATE FUNCTION public.mb14_expected(p_ot uuid) RETURNS jsonb LANGUAGE sql AS $exp$
 SELECT jsonb_build_object('asset_id',asset_id,'canonical_asset_id',canonical_asset_id,'status',status,'timer_status',timer_status,'updated_at',updated_at,'cost_center_id',cost_center_id,'work_type',work_type,'scheduled_date',scheduled_date) FROM public.maintenance_work_orders WHERE id=p_ot
$exp$;
GRANT EXECUTE ON FUNCTION public.mb14_expected(uuid) TO service_role;


