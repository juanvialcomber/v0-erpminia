-- MB14 REVIEW ONLY. No active migration. Requires MB13 and isolated preview.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_assert_standard_plan_author_v1(p_org uuid,p_actor uuid,p_module text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE p public.profiles%ROWTYPE;
BEGIN
 IF public.motil_standard_plan_authoring_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF p_actor IS NULL OR public.current_application_user_id() IS DISTINCT FROM p_actor OR p_module NOT IN ('mant_operaciones','mant_gerencial') OR p_module IS NULL THEN
  RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR lower(coalesce(p.role,'')) NOT IN ('admin','superadmin','operaciones-supervisor','jefe_mantencion')
  OR NOT (lower(p.role) IN ('admin','superadmin') OR EXISTS(SELECT 1 FROM public.role_matrix r WHERE r.cargo_id=p.cargo_id AND r.module_key=p_module AND r.access_level='ED'))
 THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_assert_standard_plan_draft_v1(p_org uuid,p_plan uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE p public.maintenance_standard_job_plans%ROWTYPE;
BEGIN
 SELECT * INTO p FROM public.maintenance_standard_job_plans WHERE organization_id=p_org AND id=p_plan FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF p.status<>'proposed' THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_DRAFT' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_applications a WHERE a.plan_id=p_plan AND (a.organization_id<>p_org OR a.work_order_id IS NOT NULL OR a.status='active'))
 OR EXISTS(SELECT 1 FROM public.work_order_standard_plan_step_executions e JOIN public.maintenance_standard_job_plan_steps s ON s.id=e.plan_step_id WHERE s.plan_id=p_plan)
 THEN RAISE EXCEPTION 'STANDARD_PLAN_BOUND' USING ERRCODE='55000'; END IF;
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_add_standard_plan_step_preview_v1(p_org uuid,p_actor uuid,p_plan uuid,p_title text,p_instructions text,p_control_requirement text,p_required_document_reference text,p_estimated_minutes numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE step_id uuid; seq integer;
BEGIN
 PERFORM public.motil_assert_standard_plan_author_v1(p_org,p_actor,'mant_operaciones');
 PERFORM public.motil_assert_standard_plan_draft_v1(p_org,p_plan);
 IF nullif(btrim(p_title),'') IS NULL OR (p_estimated_minutes IS NOT NULL AND (p_estimated_minutes<0 OR p_estimated_minutes::text IN ('NaN','Infinity','-Infinity'))) THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT coalesce(max(sequence_no),0)+1 INTO seq FROM public.maintenance_standard_job_plan_steps WHERE organization_id=p_org AND plan_id=p_plan;
 INSERT INTO public.maintenance_standard_job_plan_steps(organization_id,plan_id,sequence_no,title,instructions,control_requirement,required_document_reference,estimated_minutes)
 VALUES(p_org,p_plan,seq,btrim(p_title),nullif(btrim(p_instructions),''),nullif(btrim(p_control_requirement),''),nullif(btrim(p_required_document_reference),''),p_estimated_minutes) RETURNING id INTO step_id;
 RETURN step_id;
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_add_standard_plan_material_preview_v1(p_org uuid,p_actor uuid,p_plan uuid,p_product_code text,p_quantity numeric,p_notes text,p_bom uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,canonical,pg_temp AS $fn$
DECLARE product canonical.products%ROWTYPE; p public.maintenance_standard_job_plans%ROWTYPE; bom public.equipment_technical_bom_lines%ROWTYPE;
BEGIN
 PERFORM public.motil_assert_standard_plan_author_v1(p_org,p_actor,'mant_operaciones');
 PERFORM public.motil_assert_standard_plan_draft_v1(p_org,p_plan);
 IF nullif(btrim(p_product_code),'') IS NULL OR p_quantity IS NULL OR p_quantity<=0 OR p_quantity::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO product FROM canonical.products WHERE organization_id=p_org AND product_code=btrim(p_product_code) AND is_active=true FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STANDARD_PLAN_PRODUCT_NOT_FOUND' USING ERRCODE='55000'; END IF;
 SELECT * INTO STRICT p FROM public.maintenance_standard_job_plans WHERE organization_id=p_org AND id=p_plan;
 IF p_bom IS NOT NULL THEN
  SELECT * INTO bom FROM public.equipment_technical_bom_lines WHERE organization_id=p_org AND id=p_bom FOR SHARE;
  IF NOT FOUND OR bom.status<>'approved' OR bom.canonical_product_id IS DISTINCT FROM product.id OR (p.canonical_asset_id IS NOT NULL AND bom.canonical_asset_id IS DISTINCT FROM p.canonical_asset_id)
  THEN RAISE EXCEPTION 'STANDARD_PLAN_BOM_INVALID' USING ERRCODE='55000'; END IF;
 END IF;
 INSERT INTO public.maintenance_standard_job_plan_materials(organization_id,plan_id,canonical_product_id,bom_line_id,quantity_required,notes)
 VALUES(p_org,p_plan,product.id,p_bom,p_quantity,nullif(btrim(p_notes),''));
 RETURN jsonb_build_object('id',product.id,'product_code',product.product_code,'name',product.name);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'STANDARD_PLAN_DUPLICATE_MATERIAL' USING ERRCODE='23505';
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_create_standard_plan_preview_v1(p_org uuid,p_actor uuid,p_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,canonical,pg_temp AS $fn$
DECLARE plan_id uuid; asset uuid; step jsonb; material jsonb; hours numeric; labor numeric;
BEGIN
 PERFORM public.motil_assert_standard_plan_author_v1(p_org,p_actor,'mant_operaciones');
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR jsonb_typeof(p_payload->'steps') IS DISTINCT FROM 'array' OR jsonb_typeof(p_payload->'materials') IS DISTINCT FROM 'array'
 OR nullif(btrim(p_payload->>'planCode'),'') IS NULL OR nullif(btrim(p_payload->>'name'),'') IS NULL OR nullif(btrim(p_payload->>'workType'),'') IS NULL OR nullif(btrim(p_payload->>'reason'),'') IS NULL
 THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_payload->'steps')=0 THEN RAISE EXCEPTION 'STANDARD_PLAN_EMPTY' USING ERRCODE='55000'; END IF;
 hours:=nullif(p_payload->>'estimatedDurationHours','')::numeric; labor:=nullif(p_payload->>'laborPeopleRequired','')::numeric;
 IF hours IS NOT NULL AND (hours<0 OR hours::text IN ('NaN','Infinity','-Infinity')) OR labor IS NOT NULL AND (labor<1 OR labor<>trunc(labor) OR labor>2147483647 OR labor::text IN ('NaN','Infinity','-Infinity'))
 THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF nullif(btrim(p_payload->>'assetCode'),'') IS NOT NULL THEN
  SELECT a.id INTO asset FROM canonical.assets a WHERE a.organization_id=p_org AND a.asset_code=btrim(p_payload->>'assetCode') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'STANDARD_PLAN_ASSET_NOT_FOUND' USING ERRCODE='55000'; END IF;
 END IF;
 INSERT INTO public.maintenance_standard_job_plans(organization_id,plan_code,name,work_type,canonical_asset_id,asset_type,status,estimated_duration_hours,labor_people_required,skill_requirement,safety_controls,required_document_reference,reason,evidence_reference,proposed_by)
 VALUES(p_org,btrim(p_payload->>'planCode'),btrim(p_payload->>'name'),btrim(p_payload->>'workType'),asset,nullif(btrim(p_payload->>'assetType'),''),'proposed',hours,labor::integer,nullif(btrim(p_payload->>'skillRequirement'),''),nullif(btrim(p_payload->>'safetyControls'),''),nullif(btrim(p_payload->>'requiredDocumentReference'),''),btrim(p_payload->>'reason'),nullif(btrim(p_payload->>'evidenceReference'),''),p_actor) RETURNING id INTO plan_id;
 FOR step IN SELECT value FROM jsonb_array_elements(p_payload->'steps') LOOP
  IF jsonb_typeof(step) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM public.motil_add_standard_plan_step_preview_v1(p_org,p_actor,plan_id,step->>'title',step->>'instructions',step->>'controlRequirement',step->>'requiredDocumentReference',nullif(step->>'estimatedMinutes','')::numeric);
 END LOOP;
 FOR material IN SELECT value FROM jsonb_array_elements(p_payload->'materials') LOOP
  IF jsonb_typeof(material) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM public.motil_add_standard_plan_material_preview_v1(p_org,p_actor,plan_id,material->>'productCode',nullif(material->>'quantityRequired','')::numeric,material->>'notes',nullif(btrim(material->>'bomLineId'),'')::uuid);
 END LOOP;
 RETURN plan_id;
EXCEPTION WHEN unique_violation THEN IF SQLERRM='STANDARD_PLAN_DUPLICATE_MATERIAL' THEN RAISE; END IF; RAISE EXCEPTION 'STANDARD_PLAN_DUPLICATE_CODE' USING ERRCODE='23505';
WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023';
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_change_standard_plan_status_preview_v1(p_org uuid,p_actor uuid,p_plan uuid,p_status text,p_module text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,canonical,pg_temp AS $fn$
DECLARE p public.maintenance_standard_job_plans%ROWTYPE; orders uuid[]; schedules uuid[]; bindings jsonb; again jsonb; n integer; m record; bom public.equipment_technical_bom_lines%ROWTYPE;
BEGIN
 IF public.motil_standard_plan_authoring_preview_ready_v1() IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_PREVIEW_UNAVAILABLE' USING ERRCODE='55000'; END IF;
 IF p_status NOT IN ('approved','rejected','inactive') OR p_status IS NULL OR (p_module='mant_gerencial' AND p_status<>'approved')
 THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF public.current_application_user_id() IS DISTINCT FROM p_actor OR p_actor IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.maintenance_standard_job_plans WHERE organization_id=p_org AND id=p_plan)
 THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_FOUND' USING ERRCODE='42501'; END IF;
 -- Discover parent IDs without locks; lock every observed OT then preventive schedule, stable ID order.
 -- Never acquire a parent lock while holding the plan lock.
 SELECT coalesce(array_agg(DISTINCT work_order_id ORDER BY work_order_id) FILTER(WHERE work_order_id IS NOT NULL),'{}'::uuid[]),
 coalesce(array_agg(DISTINCT preventive_schedule_id ORDER BY preventive_schedule_id) FILTER(WHERE preventive_schedule_id IS NOT NULL),'{}'::uuid[]),
 coalesce(jsonb_agg(jsonb_build_array(id,organization_id,work_order_id,preventive_schedule_id,status) ORDER BY id),'[]'::jsonb)
 INTO orders,schedules,bindings FROM public.maintenance_standard_job_plan_applications WHERE plan_id=p_plan;
 PERFORM 1 FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=ANY(orders) ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>cardinality(orders) THEN RAISE EXCEPTION 'STANDARD_PLAN_BOUND' USING ERRCODE='55000'; END IF;
 PERFORM 1 FROM public.preventive_maintenance_schedules WHERE organization_id=p_org AND id=ANY(schedules) ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>cardinality(schedules) THEN RAISE EXCEPTION 'STANDARD_PLAN_BOUND' USING ERRCODE='55000'; END IF;
 PERFORM public.motil_assert_standard_plan_author_v1(p_org,p_actor,p_module);
 SELECT * INTO p FROM public.maintenance_standard_job_plans WHERE organization_id=p_org AND id=p_plan FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_array(id,organization_id,work_order_id,preventive_schedule_id,status) ORDER BY id),'[]'::jsonb)
 INTO again FROM public.maintenance_standard_job_plan_applications WHERE plan_id=p_plan;
 IF again IS DISTINCT FROM bindings THEN RAISE EXCEPTION 'STANDARD_PLAN_BINDING_CHANGED' USING ERRCODE='55000'; END IF;
 IF EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_applications WHERE plan_id=p_plan AND organization_id<>p_org)
 THEN RAISE EXCEPTION 'STANDARD_PLAN_BOUND' USING ERRCODE='55000'; END IF;
 IF p.status=p_status THEN
  IF p_status='approved' AND NOT EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_steps WHERE organization_id=p_org AND plan_id=p_plan AND nullif(btrim(title),'') IS NOT NULL)
  THEN RAISE EXCEPTION 'STANDARD_PLAN_EMPTY' USING ERRCODE='55000'; END IF;
  RETURN p_plan; -- never overwrite original actor/time
 END IF;
 IF cardinality(orders)>0 OR EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_applications WHERE plan_id=p_plan AND status='active')
 OR EXISTS(SELECT 1 FROM public.work_order_standard_plan_step_executions e JOIN public.maintenance_standard_job_plan_steps s ON s.id=e.plan_step_id WHERE s.plan_id=p_plan)
 OR EXISTS(SELECT 1 FROM public.work_order_standard_plan_step_executions e JOIN public.maintenance_standard_job_plan_applications a ON a.id=e.plan_application_id WHERE a.plan_id=p_plan)
 THEN RAISE EXCEPTION 'STANDARD_PLAN_BOUND' USING ERRCODE='55000'; END IF;
 IF p_status='approved' THEN
  IF p_module='mant_gerencial' AND p.status<>'proposed' THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_DRAFT' USING ERRCODE='55000'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_steps WHERE organization_id=p_org AND plan_id=p_plan)
   OR EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_steps WHERE plan_id=p_plan AND (organization_id<>p_org OR nullif(btrim(title),'') IS NULL OR sequence_no<=0 OR (estimated_minutes IS NOT NULL AND (estimated_minutes<0 OR estimated_minutes::text IN ('NaN','Infinity','-Infinity')))))
  THEN RAISE EXCEPTION 'STANDARD_PLAN_EMPTY' USING ERRCODE='55000'; END IF;
  IF p.canonical_asset_id IS NOT NULL THEN
   PERFORM 1 FROM canonical.assets WHERE organization_id=p_org AND id=p.canonical_asset_id FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'STANDARD_PLAN_ASSET_NOT_FOUND' USING ERRCODE='55000'; END IF;
  END IF;
  FOR m IN SELECT * FROM public.maintenance_standard_job_plan_materials WHERE plan_id=p_plan ORDER BY canonical_product_id FOR SHARE LOOP
   IF m.organization_id<>p_org OR m.quantity_required<=0 OR m.quantity_required::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'STANDARD_PLAN_INPUT_INVALID' USING ERRCODE='22023'; END IF;
   PERFORM 1 FROM canonical.products WHERE organization_id=p_org AND id=m.canonical_product_id AND is_active=true FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'STANDARD_PLAN_PRODUCT_NOT_FOUND' USING ERRCODE='55000'; END IF;
   IF m.bom_line_id IS NOT NULL THEN
    SELECT * INTO bom FROM public.equipment_technical_bom_lines WHERE organization_id=p_org AND id=m.bom_line_id FOR SHARE;
    IF NOT FOUND OR bom.status<>'approved' OR bom.canonical_product_id IS DISTINCT FROM m.canonical_product_id OR (p.canonical_asset_id IS NOT NULL AND bom.canonical_asset_id IS DISTINCT FROM p.canonical_asset_id) THEN RAISE EXCEPTION 'STANDARD_PLAN_BOM_INVALID' USING ERRCODE='55000'; END IF;
   END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_applications WHERE plan_id=p_plan AND preventive_schedule_id IS NOT NULL GROUP BY preventive_schedule_id HAVING count(*)>1)
  OR EXISTS(SELECT 1 FROM public.maintenance_standard_job_plan_applications WHERE preventive_schedule_id=ANY(schedules) AND status='active' AND plan_id<>p_plan)
  OR EXISTS(SELECT 1 FROM public.preventive_maintenance_schedules s WHERE s.id=ANY(schedules) AND ((s.canonical_asset_id IS NOT NULL AND s.asset_id IS NOT NULL AND s.canonical_asset_id IS DISTINCT FROM s.asset_id) OR (p.canonical_asset_id IS NOT NULL AND p.canonical_asset_id IS DISTINCT FROM coalesce(s.canonical_asset_id,s.asset_id)) OR NOT EXISTS(SELECT 1 FROM canonical.assets ca WHERE ca.organization_id=p_org AND ca.id=coalesce(s.canonical_asset_id,s.asset_id))))
  THEN RAISE EXCEPTION 'STANDARD_PLAN_BINDING_CHANGED' USING ERRCODE='55000'; END IF;
  UPDATE public.maintenance_standard_job_plan_applications SET status='active' WHERE organization_id=p_org AND plan_id=p_plan AND preventive_schedule_id IS NOT NULL AND status='inactive';
 END IF;
 UPDATE public.maintenance_standard_job_plans SET status=p_status,approved_by=CASE WHEN p_status='approved' THEN p_actor ELSE NULL END,
 approved_at=CASE WHEN p_status='approved' THEN now() ELSE NULL END,updated_at=now() WHERE organization_id=p_org AND id=p_plan;
 RETURN p_plan;
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_standard_plan_authoring_preview_ready_v1()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $fn$ SELECT false; $fn$;
REVOKE ALL ON FUNCTION public.motil_assert_standard_plan_author_v1(uuid,uuid,text),public.motil_assert_standard_plan_draft_v1(uuid,uuid),public.motil_add_standard_plan_step_preview_v1(uuid,uuid,uuid,text,text,text,text,numeric),public.motil_add_standard_plan_material_preview_v1(uuid,uuid,uuid,text,numeric,text,uuid),public.motil_create_standard_plan_preview_v1(uuid,uuid,jsonb),public.motil_change_standard_plan_status_preview_v1(uuid,uuid,uuid,text,text),public.motil_standard_plan_authoring_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_assert_standard_plan_author_v1(uuid,uuid,text),public.motil_assert_standard_plan_draft_v1(uuid,uuid),public.motil_add_standard_plan_step_preview_v1(uuid,uuid,uuid,text,text,text,text,numeric),public.motil_add_standard_plan_material_preview_v1(uuid,uuid,uuid,text,numeric,text,uuid),public.motil_create_standard_plan_preview_v1(uuid,uuid,jsonb),public.motil_change_standard_plan_status_preview_v1(uuid,uuid,uuid,text,text),public.motil_standard_plan_authoring_preview_ready_v1() TO service_role;
COMMIT;


