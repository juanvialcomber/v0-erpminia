-- MB13 REVIEW ONLY. Parent-first transaction for generic OT PATCH.
-- Install after MB10/11 execution and workshop helpers in isolated fixture.
-- No hard-delete is exposed; cancellation retains history.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_patch_work_order_preview_v2(p_org uuid,p_ot uuid,p_expected jsonb,p_values jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE a uuid; w public.maintenance_work_orders%ROWTYPE; u public.maintenance_work_orders%ROWTYPE;
 p public.profiles%ROWTYPE; pe public.people%ROWTYPE; ed boolean:=false; old_status text; next_status text;
 key text; next_person uuid; next_person_name text; next_cost_center uuid; next_hours numeric; next_entry numeric; next_exit numeric;
 next_unit text; next_work_type text; next_priority text; next_schedule date; next_title text; v_now timestamptz;
 cargo text; site text; assignee_title text; has_dj boolean; has_sp boolean; has_pe boolean; site_count int;
 changed_fields text[]; measured numeric; has_structural boolean;
BEGIN
 IF jsonb_typeof(p_expected) IS DISTINCT FROM 'object' OR jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR p_values='{}'::jsonb
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_values) AS k WHERE k NOT IN ('status','title','description','work_type','priority','scheduled_date','assigned_person_id','assigned_to_name','actual_duration_hours','root_cause','preventive_actions','meter_reading','meter_unit','meter_exit_reading','cost_center_id'))
 THEN RAISE EXCEPTION 'LIFECYCLE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 a:=public.motil_lock_execution_writer_v1(p_org,p_ot);
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 -- Every mutation validates the observed parent version and identity again.
 IF NOT (p_expected ?& ARRAY['status','updated_at','start_date','assigned_person_id','canonical_asset_id','meter_reading','meter_exit_reading','meter_unit','timer_status','timer_start_time','actual_duration_hours','support_people'])
 OR w.status IS DISTINCT FROM p_expected->>'status'
 OR w.updated_at IS DISTINCT FROM (p_expected->>'updated_at')::timestamp
 OR w.start_date IS DISTINCT FROM (p_expected->>'start_date')::timestamp
 OR w.assigned_person_id IS DISTINCT FROM (p_expected->>'assigned_person_id')::uuid
 OR w.canonical_asset_id IS DISTINCT FROM (p_expected->>'canonical_asset_id')::uuid
 OR w.meter_reading IS DISTINCT FROM (p_expected->>'meter_reading')::numeric
 OR w.meter_exit_reading IS DISTINCT FROM (p_expected->>'meter_exit_reading')::numeric
 OR w.meter_unit IS DISTINCT FROM p_expected->>'meter_unit'
 OR w.timer_status IS DISTINCT FROM p_expected->>'timer_status'
 OR w.timer_start_time IS DISTINCT FROM (p_expected->>'timer_start_time')::timestamptz
 OR w.actual_duration_hours IS DISTINCT FROM (p_expected->>'actual_duration_hours')::numeric
 OR coalesce(to_jsonb(w.support_people),'null'::jsonb) IS DISTINCT FROM p_expected->'support_people'
 THEN RAISE EXCEPTION 'LIFECYCLE_ORDER_CHANGED' USING ERRCODE='55000'; END IF;
 SELECT * INTO STRICT p FROM public.profiles WHERE id=a AND organization_id=p_org FOR SHARE;
 IF lower(coalesce(p.role,''))<>'tecnico' THEN
  IF lower(coalesce(p.role,'')) IN ('admin','superadmin','super_admin') THEN ed:=true;
  ELSE PERFORM 1 FROM public.role_matrix WHERE cargo_id=p.cargo_id AND module_key='mant_operaciones' AND access_level='ED' FOR SHARE; ed:=FOUND; END IF;
 END IF;
 IF NOT ed AND NOT (p_values=jsonb_build_object('status','in_progress') OR
   NOT EXISTS(SELECT 1 FROM jsonb_object_keys(p_values) k WHERE k NOT IN ('root_cause','preventive_actions','actual_duration_hours','meter_reading','meter_unit','meter_exit_reading')))
 THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 old_status:=lower(coalesce(w.status,''));
 next_status:=CASE WHEN p_values?'status' THEN lower(btrim(coalesce(p_values->>'status',''))) ELSE old_status END;
 IF next_status IN ('completed','closed') THEN RAISE EXCEPTION 'CLOSE_ATOMIC_RPC_REQUIRED' USING ERRCODE='42501'; END IF;
 IF next_status NOT IN ('open','assigned','pending','planned','in_progress','paused','cancelled','canceled') THEN RAISE EXCEPTION 'LIFECYCLE_STATUS_INVALID' USING ERRCODE='22023'; END IF;
 IF old_status IN ('in_progress','paused') AND next_status IN ('open','assigned','pending','planned') THEN
  RAISE EXCEPTION 'LIFECYCLE_BACKWARD_TRANSITION' USING ERRCODE='55000'; END IF;
 IF next_status='paused' AND old_status<>'paused' AND w.timer_status IS DISTINCT FROM 'paused' THEN
  RAISE EXCEPTION 'LIFECYCLE_TIMER_ACTIVE' USING ERRCODE='55000'; END IF;
 IF next_status IN ('cancelled','canceled') THEN
  IF NOT ed THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
  IF w.timer_status IS DISTINCT FROM 'idle' OR EXISTS(SELECT 1 FROM public.work_order_labor_entries WHERE organization_id=p_org AND work_order_id=p_ot AND ended_at IS NULL)
   THEN RAISE EXCEPTION 'LIFECYCLE_TIMER_ACTIVE' USING ERRCODE='55000'; END IF;
  IF EXISTS(SELECT 1 FROM public.procurement_operational_orders WHERE organization_id=p_org AND work_order_id=p_ot AND status IN ('issued','partially_received'))
    -- Accepted physical receipt evidence remains a financial/logistics fact.
    -- Cancellation can't silently presume later stock reconciliation, including
    -- line-only canonical receipts that have no operational projection.
    OR EXISTS(SELECT 1 FROM public.procurement_operational_orders o
      JOIN public.procurement_operational_receipts r ON r.organization_id=o.organization_id AND r.order_id=o.id
      JOIN public.procurement_operational_receipt_lines rl ON rl.organization_id=r.organization_id AND rl.receipt_id=r.id
      WHERE o.organization_id=p_org AND o.work_order_id=p_ot AND rl.quantity_accepted>0)
    OR EXISTS(SELECT 1 FROM canonical.goods_receipt_lines rl
      JOIN canonical.goods_receipts gr ON gr.id=rl.receipt_id AND gr.organization_id=rl.organization_id
      JOIN canonical.purchase_orders po ON po.id=gr.purchase_order_id AND po.organization_id=gr.organization_id
      JOIN canonical.purchase_order_lines pol ON pol.id=rl.purchase_order_line_id AND pol.purchase_order_id=po.id AND pol.organization_id=po.organization_id
      LEFT JOIN canonical.procurement_requests header ON header.id=po.procurement_request_id AND header.organization_id=po.organization_id
      LEFT JOIN canonical.procurement_request_lines reqline ON reqline.id=pol.procurement_request_line_id AND reqline.organization_id=po.organization_id
      LEFT JOIN canonical.procurement_requests linereq ON linereq.id=reqline.request_id AND linereq.organization_id=po.organization_id
      WHERE po.organization_id=p_org AND rl.quantity_accepted>0 AND (header.work_order_id=p_ot OR linereq.work_order_id=p_ot))
    OR EXISTS(SELECT 1 FROM public.work_order_parts WHERE organization_id=p_org AND work_order_id=p_ot AND status<>'cancelled'
      AND (coalesce(quantity_issued,0)>coalesce(quantity_installed,0)+coalesce(quantity_returned,0) OR (status='reserved' AND coalesce(quantity_reserved,0)>0)))
   THEN RAISE EXCEPTION 'LIFECYCLE_SUPPLY_OPEN' USING ERRCODE='55000'; END IF;
 END IF;
 has_structural:=p_values ?| ARRAY['work_type','priority','scheduled_date','assigned_person_id','assigned_to_name','cost_center_id'];
 IF old_status IN ('in_progress','paused') AND has_structural THEN RAISE EXCEPTION 'LIFECYCLE_PLANNING_FROZEN' USING ERRCODE='55000'; END IF;
 next_work_type:=CASE WHEN p_values?'work_type' THEN nullif(btrim(p_values->>'work_type'),'') ELSE w.work_type END;
 next_priority:=CASE WHEN p_values?'priority' THEN nullif(btrim(p_values->>'priority'),'') ELSE w.priority END;
 next_schedule:=CASE WHEN p_values?'scheduled_date' THEN (p_values->>'scheduled_date')::date ELSE w.scheduled_date END;
 IF lower(coalesce(w.work_type,''))='emergency' AND (lower(coalesce(next_work_type,''))<>'emergency' OR (p_values?'priority' AND lower(coalesce(next_priority,''))<>'critical'))
 THEN RAISE EXCEPTION 'LIFECYCLE_EMERGENCY_FIXED' USING ERRCODE='55000'; END IF;
 next_title:=CASE WHEN p_values?'title' THEN nullif(btrim(p_values->>'title'),'') ELSE w.title END;
 IF next_title IS NULL THEN RAISE EXCEPTION 'LIFECYCLE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 next_person:=CASE WHEN p_values?'assigned_person_id' THEN (p_values->>'assigned_person_id')::uuid ELSE w.assigned_person_id END;
 next_person_name:=w.assigned_to_name;
 IF p_values?'assigned_to_name' AND NOT p_values?'assigned_person_id' THEN RAISE EXCEPTION 'LIFECYCLE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF p_values?'assigned_person_id' THEN
  IF w.timer_status IS DISTINCT FROM 'idle' THEN RAISE EXCEPTION 'LIFECYCLE_TIMER_ACTIVE' USING ERRCODE='55000'; END IF;
  IF next_person IS NULL THEN next_person_name:=NULL;
  ELSE
   SELECT * INTO pe FROM public.people WHERE id=next_person AND organization_id=p_org AND employment_status='active' AND profile_id IS NOT NULL FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'LIFECYCLE_ASSIGNEE_INVALID' USING ERRCODE='55000'; END IF;
   IF jsonb_typeof(w.support_people) IS DISTINCT FROM 'array' OR w.support_people @> jsonb_build_array(jsonb_build_object('person_id',next_person::text))
   THEN RAISE EXCEPTION 'LIFECYCLE_ASSIGNEE_INVALID' USING ERRCODE='55000'; END IF;
   IF p.cargo_id IS NOT NULL THEN SELECT lower(btrim(name)) INTO cargo FROM public.cargos WHERE id=p.cargo_id FOR SHARE; END IF;
   site:=CASE cargo WHEN 'jefe de taller mina don jaime' THEN 'Don Jaime' WHEN 'jefe de taller mina san pedro' THEN 'San Pedro' WHEN 'jefe de taller mina peumo' THEN 'Peumo' END;
   IF site IS NOT NULL THEN
    assignee_title:=translate(lower(coalesce(pe.role_title,'')),'áéíóúüñ','aeiouun');
    has_dj:=assignee_title~'\mdon\s+jaime\M'; has_sp:=assignee_title~'\msan\s+pedro\M'; has_pe:=assignee_title~'\mpeumo\M';
    site_count:=has_dj::int+has_sp::int+has_pe::int;
    IF site_count>1 OR (site_count=1 AND assignee_title~'\m(mina|mecanico|taller)\M'
      AND CASE WHEN has_dj THEN site<>'Don Jaime' WHEN has_sp THEN site<>'San Pedro' ELSE site<>'Peumo' END)
    THEN RAISE EXCEPTION 'CLOSE_WORKSHOP_DENIED' USING ERRCODE='42501'; END IF;
   END IF;
   next_person_name:=pe.full_name;
  END IF;
 END IF;
 next_cost_center:=CASE WHEN p_values?'cost_center_id' THEN (p_values->>'cost_center_id')::uuid ELSE w.cost_center_id END;
 IF next_cost_center IS DISTINCT FROM w.cost_center_id THEN
  IF EXISTS(SELECT 1 FROM public.procurement_operational_orders WHERE organization_id=p_org AND work_order_id=p_ot AND status IN ('issued','partially_received')) THEN RAISE EXCEPTION 'LIFECYCLE_SUPPLY_OPEN' USING ERRCODE='55000'; END IF;
  IF next_cost_center IS NOT NULL THEN
   PERFORM 1 FROM public.cost_centers WHERE id=next_cost_center AND organization_id=p_org AND (status IS NULL OR status='active') FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'LIFECYCLE_COST_CENTER_INVALID' USING ERRCODE='55000'; END IF;
  END IF;
 END IF;
 next_hours:=CASE WHEN p_values?'actual_duration_hours' THEN (p_values->>'actual_duration_hours')::numeric ELSE w.actual_duration_hours END;
 IF p_values?'actual_duration_hours' THEN
  measured:=greatest(coalesce(w.total_timer_seconds,0),coalesce(w.total_timer_minutes,0)*60)::numeric/3600;
  IF w.timer_status='running' OR next_hours::text IN ('NaN','Infinity','-Infinity') OR next_hours<0 OR (measured>0 AND (next_hours IS NULL OR next_hours<measured))
   THEN RAISE EXCEPTION 'LIFECYCLE_DURATION_INVALID' USING ERRCODE='55000'; END IF;
 END IF;
 next_entry:=CASE WHEN p_values?'meter_reading' THEN (p_values->>'meter_reading')::numeric ELSE w.meter_reading END;
 next_exit:=CASE WHEN p_values?'meter_exit_reading' THEN (p_values->>'meter_exit_reading')::numeric ELSE w.meter_exit_reading END;
 next_unit:=CASE WHEN p_values?'meter_unit' THEN nullif(btrim(p_values->>'meter_unit'),'') ELSE w.meter_unit END;
 IF p_values ?| ARRAY['meter_reading','meter_exit_reading','meter_unit'] THEN
  IF w.canonical_asset_id IS NULL OR next_entry::text IN ('NaN','Infinity','-Infinity') OR next_exit::text IN ('NaN','Infinity','-Infinity')
  OR next_entry<0 OR next_exit<0 OR (next_exit IS NOT NULL AND (next_entry IS NULL OR next_exit<next_entry))
  OR (w.meter_unit IS NOT NULL AND (w.meter_reading IS NOT NULL OR w.meter_exit_reading IS NOT NULL) AND next_unit IS DISTINCT FROM w.meter_unit)
  THEN RAISE EXCEPTION 'LIFECYCLE_METER_INVALID' USING ERRCODE='22023'; END IF;
 END IF;
 IF next_status='in_progress' AND old_status<>'in_progress' THEN
  PERFORM public.motil_assert_start_admission_preview_v1(p_org,p_ot,next_person,w.canonical_asset_id,next_work_type,next_schedule,true);
 END IF;
 v_now:=clock_timestamp();
 UPDATE public.maintenance_work_orders SET status=CASE WHEN p_values?'status' THEN next_status ELSE w.status END,title=next_title,
 start_date=CASE WHEN next_status='in_progress' AND old_status<>'in_progress' THEN coalesce(w.start_date,v_now AT TIME ZONE 'UTC') ELSE w.start_date END,
 description=CASE WHEN p_values?'description' THEN p_values->>'description' ELSE w.description END,
 work_type=next_work_type,priority=next_priority,scheduled_date=next_schedule,
 assigned_person_id=next_person,assigned_to_name=next_person_name,
 actual_duration_hours=next_hours,
 root_cause=CASE WHEN p_values?'root_cause' THEN p_values->>'root_cause' ELSE w.root_cause END,
 preventive_actions=CASE WHEN p_values?'preventive_actions' THEN p_values->>'preventive_actions' ELSE w.preventive_actions END,
 meter_reading=next_entry,meter_exit_reading=next_exit,meter_unit=next_unit,cost_center_id=next_cost_center,
 updated_at=v_now AT TIME ZONE 'UTC'
 WHERE organization_id=p_org AND id=p_ot RETURNING * INTO u;
 SELECT array_agg(k ORDER BY k) INTO changed_fields FROM jsonb_object_keys(p_values) k WHERE k<>'assigned_to_name';
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,CASE WHEN next_status IN ('cancelled','canceled') THEN 'work_order_cancelled' ELSE 'work_order_updated' END,
 v_now,a,'maintenance_work_orders',p_ot::text,CASE WHEN next_status IN ('cancelled','canceled') THEN 'Orden anulada por usuario autorizado' ELSE 'Orden actualizada por usuario autorizado' END,
 jsonb_build_object('changed_fields',changed_fields));
 RETURN to_jsonb(u);
END;$fn$;


CREATE OR REPLACE FUNCTION public.motil_lifecycle_preview_ready_v2() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT false$$;
REVOKE ALL ON FUNCTION public.motil_patch_work_order_preview_v2(uuid,uuid,jsonb,jsonb),public.motil_lifecycle_preview_ready_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_patch_work_order_preview_v2(uuid,uuid,jsonb,jsonb),public.motil_lifecycle_preview_ready_v2() TO service_role;
COMMIT;
