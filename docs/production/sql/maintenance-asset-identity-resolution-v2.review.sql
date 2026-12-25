-- MB-14 REVIEW ONLY. Existing legacy RPC is catalog-only, not in repo.
-- No active migration: no hosted execution, no production or shared preview changes.
BEGIN;
DO $legacy$
DECLARE f regprocedure:=to_regprocedure('public.resolve_missing_work_order_asset_identity_v1(uuid,uuid,uuid,uuid)');
BEGIN
 IF f IS NULL OR md5(pg_get_functiondef(f)) IS DISTINCT FROM '5fe82a0647ab1914b0f27c46342763c5' THEN
   RAISE EXCEPTION 'ASSET_IDENTITY_LEGACY_PREIMAGE_CHANGED';
 END IF;
END;$legacy$;
-- Retain the historical signature/body for owner-led audit; server/client
-- execution is disabled only at the independently approved cutover.
REVOKE EXECUTE ON FUNCTION public.resolve_missing_work_order_asset_identity_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.motil_asset_identity_preview_ready_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;

CREATE OR REPLACE FUNCTION public.motil_resolve_missing_work_order_asset_identity_preview_v2(
 p_org uuid,p_ot uuid,p_canonical_asset uuid,p_request_id uuid,p_expected jsonb,p_evidence_kind text,p_evidence_reference text,p_note text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,canonical,pg_temp AS $resolve$
DECLARE a uuid:=public.current_application_user_id(); actor public.profiles%ROWTYPE; w public.maintenance_work_orders%ROWTYPE;
 target canonical.assets%ROWTYPE; source canonical.assets%ROWTYPE; alias_row canonical.asset_identity_aliases%ROWTYPE;
 cargo_name text; actor_ids uuid[]; site text; location_name text; admin_role boolean; expected jsonb; r record; dependent boolean;
 prior public.work_order_events%ROWTYPE; event_id bigint; stamp timestamp; evidence jsonb;
BEGIN
 IF public.motil_asset_identity_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF p_org IS NULL OR p_ot IS NULL OR p_canonical_asset IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' OR p_evidence_kind IS NULL OR p_evidence_kind NOT IN ('existing_canonical_reference','approved_alias_reference') OR nullif(btrim(p_evidence_reference),'') IS NULL OR length(btrim(coalesce(p_note,'')))<8 OR length(p_note)>1000 THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO actor FROM public.profiles WHERE id=a AND organization_id=p_org FOR SHARE;
 IF NOT FOUND OR lower(coalesce(actor.status,''))<>'active' OR lower(coalesce(actor.role,'')) IN ('','tecnico') THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT lower(btrim(c.name)) INTO cargo_name FROM public.cargos c WHERE c.id=actor.cargo_id FOR SHARE;
 admin_role:=lower(actor.role) IN ('admin','superadmin','super_admin');
 IF NOT admin_role THEN
   IF cargo_name IS NULL OR NOT(cargo_name IN ('jefe departamento de mantenimiento','jefe de planificación','jefe de equipos móviles y estacionarios','jefe de taller mina don jaime','jefe de taller mina san pedro','jefe de taller mina peumo')) OR NOT EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=actor.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED' FOR SHARE) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
   SELECT array_agg(pe.id) INTO actor_ids FROM (SELECT p.id FROM public.people p WHERE p.organization_id=p_org AND p.profile_id=a AND p.employment_status='active' ORDER BY p.id LIMIT 2 FOR SHARE) pe;
   IF coalesce(cardinality(actor_ids),0)<>1 THEN RAISE EXCEPTION 'CLOSE_IDENTITY_UNCONFIRMED' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);

 -- A prior exact request receipt is read-only; it cannot change a resolved OT.
 IF w.canonical_asset_id IS NOT NULL THEN
   IF w.canonical_asset_id IS DISTINCT FROM p_canonical_asset THEN RAISE EXCEPTION 'ASSET_IDENTITY_ALREADY_RESOLVED' USING ERRCODE='55000'; END IF;
   SELECT * INTO prior FROM public.work_order_events e WHERE e.organization_id=p_org AND e.work_order_id=p_ot AND e.event_type='asset_identity_resolved' AND e.actor_id=a AND e.canonical_asset_id=p_canonical_asset AND e.payload->>'request_id'=p_request_id::text ORDER BY e.id DESC LIMIT 1;
   IF NOT FOUND OR prior.payload->'previous' IS DISTINCT FROM p_expected OR prior.payload->>'evidence_kind' IS DISTINCT FROM p_evidence_kind OR prior.payload->>'evidence_reference' IS DISTINCT FROM p_evidence_reference OR prior.payload->>'review_note' IS DISTINCT FROM btrim(p_note) THEN RAISE EXCEPTION 'ASSET_IDENTITY_ALREADY_RESOLVED' USING ERRCODE='55000'; END IF;
   RETURN jsonb_build_object('work_order_id',w.id,'canonical_asset_id',w.canonical_asset_id,'event_id',prior.id,'request_id',p_request_id,'existing',true);
 END IF;

 IF coalesce(w.status,'') NOT IN ('open','assigned','pending','planned') OR w.timer_status IS DISTINCT FROM 'idle' OR w.timer_start_time IS NOT NULL OR coalesce(w.total_timer_seconds,0)<>0 OR coalesce(w.total_timer_minutes,0)<>0 OR w.start_date IS NOT NULL OR w.closed_at IS NOT NULL OR w.closed_by IS NOT NULL OR w.completion_date IS NOT NULL OR coalesce(w.actual_duration_hours,0)<>0 OR coalesce(w.down_time_hours,0)<>0 OR coalesce(w.external_cost,0)<>0 OR w.meter_reading IS NOT NULL OR w.meter_exit_reading IS NOT NULL OR jsonb_typeof(w.support_people) IS DISTINCT FROM 'array' OR jsonb_array_length(w.support_people)<>0 OR lower(coalesce(w.work_type,'')) IN ('','general') THEN RAISE EXCEPTION 'ASSET_IDENTITY_EXECUTION_OR_GENERAL_BLOCKED' USING ERRCODE='55000'; END IF;
 expected:=jsonb_build_object('asset_id',w.asset_id,'canonical_asset_id',w.canonical_asset_id,'status',w.status,'timer_status',w.timer_status,'updated_at',w.updated_at,'cost_center_id',w.cost_center_id,'work_type',w.work_type,'scheduled_date',w.scheduled_date);
 IF expected IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'ASSET_IDENTITY_PREIMAGE_CHANGED' USING ERRCODE='55000'; END IF;
 IF w.asset_id IS NULL THEN RAISE EXCEPTION 'ASSET_IDENTITY_VERIFIED_SOURCE_REQUIRED' USING ERRCODE='55000'; END IF;

 -- Existing asset_id is itself a canonical FK (verified live catalog). No
 -- manufacturer/name/model similarity, no manual code-only matching, no cost inference.
 SELECT * INTO source FROM canonical.assets WHERE organization_id=p_org AND id=w.asset_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSET_IDENTITY_VERIFIED_SOURCE_REQUIRED' USING ERRCODE='55000'; END IF;
 SELECT * INTO target FROM canonical.assets WHERE organization_id=p_org AND id=p_canonical_asset AND is_active=true AND validation_status IN ('valid','warning') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSET_IDENTITY_TARGET_DENIED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM canonical.asset_identity_aliases d WHERE d.organization_id=p_org AND d.source_asset_id=target.id AND d.is_active FOR SHARE) THEN RAISE EXCEPTION 'ASSET_IDENTITY_ALIAS_CHAIN_BLOCKED' USING ERRCODE='55000'; END IF;
 IF p_evidence_kind='existing_canonical_reference' THEN
   IF source.id IS DISTINCT FROM target.id OR p_evidence_reference IS DISTINCT FROM 'canonical.assets/'||source.id::text THEN RAISE EXCEPTION 'ASSET_IDENTITY_VERIFIED_SOURCE_REQUIRED' USING ERRCODE='55000'; END IF;
   evidence:=jsonb_build_object('source_asset_id',source.id,'source_hash',source.source_hash);
 ELSE
   SELECT * INTO alias_row FROM canonical.asset_identity_aliases d WHERE d.organization_id=p_org AND d.source_asset_id=source.id AND d.target_asset_id=target.id AND d.is_active=true FOR SHARE;
   IF NOT FOUND OR source.is_active IS DISTINCT FROM false OR nullif(btrim(alias_row.evidence_rule),'') IS NULL OR nullif(btrim(alias_row.approval_basis),'') IS NULL OR p_evidence_reference IS DISTINCT FROM 'canonical.asset_identity_aliases/'||alias_row.id::text THEN RAISE EXCEPTION 'ASSET_IDENTITY_VERIFIED_SOURCE_REQUIRED' USING ERRCODE='55000'; END IF;
   evidence:=jsonb_build_object('source_asset_id',source.id,'target_asset_id',target.id,'alias_id',alias_row.id,'evidence_rule',alias_row.evidence_rule,'approval_basis',alias_row.approval_basis);
 END IF;
 site:=CASE cargo_name WHEN 'jefe de taller mina don jaime' THEN 'don jaime' WHEN 'jefe de taller mina san pedro' THEN 'san pedro' WHEN 'jefe de taller mina peumo' THEN 'peumo' END;
 IF site IS NOT NULL THEN
   location_name:=regexp_replace(lower(btrim(coalesce(target.location,''))),'^mina[[:space:]]+','');
   IF location_name IS DISTINCT FROM site THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
 END IF;

 -- No rewrites of linked cost, procurement, source, history, stock, resource,
 -- evidence, plan or review rows. Even matching child references require a
 -- separate scope-specific reconciliation; do not move historic cost by joining a new asset.
 IF EXISTS(SELECT 1 FROM public.work_order_closure_cost_snapshots s WHERE s.work_order_id=p_ot) THEN RAISE EXCEPTION 'ASSET_IDENTITY_SNAPSHOT_EXISTS' USING ERRCODE='55000'; END IF;
 FOR r IN SELECT * FROM (VALUES
   ('canonical','procurement_events','work_order_id'),
   ('canonical','procurement_requests','work_order_id'),
   ('public','asset_renewal_execution_links','work_order_id'),
   ('public','maintenance_campaign_dependencies','predecessor_work_order_id'),
   ('public','maintenance_campaign_dependencies','successor_work_order_id'),
   ('public','maintenance_campaign_work_orders','work_order_id'),
   ('public','maintenance_fluid_usage_records','work_order_id'),
   ('public','maintenance_planning_decisions','linked_work_order_id'),
   ('public','maintenance_standard_job_plan_applications','work_order_id'),
   ('public','maintenance_waste_records','work_order_id'),
   ('public','motil_message_work_order_contexts','work_order_id'),
   ('public','motil_operational_commitments','recovery_work_order_id'),
   ('public','operational_maintenance_reviews','linked_work_order_id'),
   ('public','operational_shift_handovers','work_order_id'),
   ('public','os_handoff_constancias_v1','work_order_id'),
   ('public','people_case_events','work_order_id'),
   ('public','person_performance_evaluations','work_order_id'),
   ('public','planning_weekly_work_items','linked_work_order_id'),
   ('public','preventive_maintenance_schedules','generated_work_order_id'),
   ('public','procurement_intake_requests','work_order_id'),
   ('public','procurement_operational_orders','work_order_id'),
   ('public','stock_movements','work_order_id'),
   ('public','telemetry_condition_events','work_order_id'),
   ('public','tire_events','work_order_id'),
   ('public','tire_work_order_actions','work_order_id'),
   ('public','warehouse_consumption_vouchers','work_order_id'),
   ('public','work_order_close_delegations','work_order_id'),
   ('public','work_order_close_technician_handoffs','work_order_id'),
   ('public','work_order_evidence_files','work_order_id'),
   ('public','work_order_external_services','work_order_id'),
   ('public','work_order_labor_entries','work_order_id'),
   ('public','work_order_material_approval_installations','work_order_id'),
   ('public','work_order_material_requirements','work_order_id'),
   ('public','work_order_parts','work_order_id'),
   ('public','work_order_runtime_evidence','work_order_id'),
   ('public','work_order_standard_plan_step_executions','work_order_id'),
   ('public','work_order_supervisor_reviews','work_order_id'),
   ('public','work_order_supply_needs','work_order_id')
 ) AS d(schema_name,table_name,column_name) LOOP
   -- Constants only; omit no table silently on an incompatible schema.
   IF to_regclass(format('%I.%I',r.schema_name,r.table_name)) IS NULL THEN RAISE EXCEPTION 'ASSET_IDENTITY_DEPENDENCY_SCHEMA_CHANGED' USING ERRCODE='55000'; END IF;
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I.%I WHERE %I=$1)',r.schema_name,r.table_name,r.column_name) INTO dependent USING p_ot;
   IF dependent THEN RAISE EXCEPTION 'ASSET_IDENTITY_LINKED_EVIDENCE_EXISTS' USING ERRCODE='55000'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.work_order_events e WHERE e.work_order_id=p_ot AND (
   e.organization_id IS DISTINCT FROM p_org OR (e.canonical_asset_id IS NOT NULL AND e.canonical_asset_id IS DISTINCT FROM target.id AND e.canonical_asset_id IS DISTINCT FROM source.id) OR
   e.event_type NOT IN ('work_order_created','work_order_updated','assignee_changed','priority_changed','cost_center_changed','schedule_changed','work_type_changed','planned_hours_changed','work_order_replanned','status_changed') OR
   (e.event_type='status_changed' AND (coalesce(e.payload->>'from','') NOT IN ('open','assigned','pending','planned') OR coalesce(e.payload->>'to','') NOT IN ('open','assigned','pending','planned')))
 )) THEN RAISE EXCEPTION 'ASSET_IDENTITY_LINKED_EVIDENCE_EXISTS' USING ERRCODE='55000'; END IF;
 stamp:=clock_timestamp() AT TIME ZONE 'UTC';
 UPDATE public.maintenance_work_orders SET canonical_asset_id=target.id,updated_at=stamp WHERE organization_id=p_org AND id=p_ot RETURNING * INTO w;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,target.id,'asset_identity_resolved',clock_timestamp(),a,'maintenance_work_orders',p_ot::text,'Identidad canónica vinculada con evidencia verificada',jsonb_build_object('request_id',p_request_id,'previous',expected,'evidence_kind',p_evidence_kind,'evidence_reference',p_evidence_reference,'review_note',btrim(p_note),'evidence',evidence,'canonical_asset_id',target.id,'asset_code',target.asset_code)) RETURNING id INTO event_id;
 RETURN jsonb_build_object('work_order_id',w.id,'canonical_asset_id',w.canonical_asset_id,'event_id',event_id,'request_id',p_request_id,'existing',false);
END;$resolve$;
REVOKE ALL ON FUNCTION public.motil_asset_identity_preview_ready_v1(),public.motil_resolve_missing_work_order_asset_identity_preview_v2(uuid,uuid,uuid,uuid,jsonb,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_asset_identity_preview_ready_v1(),public.motil_resolve_missing_work_order_asset_identity_preview_v2(uuid,uuid,uuid,uuid,jsonb,text,text,text) TO service_role;
COMMIT;

