-- MB-13 REVIEW ONLY. Install after MB10 plan/runtime and MB11 workshop-scope helpers.
-- Planning availability is the canonical inventory snapshot, not a stock reservation.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_apply_standard_plan_preview_v1(p_org uuid,p_ot uuid,p_plan uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
DECLARE
 w public.maintenance_work_orders%ROWTYPE;
 p public.maintenance_standard_job_plans%ROWTYPE;
 ap public.maintenance_standard_job_plan_applications%ROWTYPE;
 a uuid; actor_profile public.profiles%ROWTYPE; n integer:=0; m record;
BEGIN
 IF p_plan IS NULL OR p_actor IS NULL THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 -- Existing helper locks parent first, rejects closed/historical and verifies identity.
 a:=public.motil_lock_execution_writer_v1(p_org,p_ot);
 IF a IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);
 SELECT * INTO STRICT actor_profile FROM public.profiles WHERE id=a AND organization_id=p_org FOR SHARE;
 IF lower(coalesce(actor_profile.role,'')) NOT IN ('superadmin','admin','operaciones-supervisor','jefe_mantencion')
 OR NOT (lower(actor_profile.role) IN ('admin','superadmin') OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=actor_profile.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED'))
 THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 SELECT * INTO p FROM public.maintenance_standard_job_plans WHERE organization_id=p_org AND id=p_plan FOR UPDATE;
 IF NOT FOUND OR p.status<>'approved' THEN RAISE EXCEPTION 'STANDARD_PLAN_NOT_APPROVED' USING ERRCODE='55000'; END IF;
 IF p.canonical_asset_id IS NOT NULL AND p.canonical_asset_id IS DISTINCT FROM w.canonical_asset_id
 THEN RAISE EXCEPTION 'STANDARD_PLAN_ASSET_MISMATCH' USING ERRCODE='55000'; END IF;
 SELECT * INTO ap FROM public.maintenance_standard_job_plan_applications
 WHERE organization_id=p_org AND work_order_id=p_ot AND status='active' FOR UPDATE;
 IF FOUND AND ap.plan_id<>p_plan THEN RAISE EXCEPTION 'STANDARD_PLAN_ALREADY_ACTIVE' USING ERRCODE='55000'; END IF;
 IF ap.id IS NULL THEN
   INSERT INTO public.maintenance_standard_job_plan_applications(organization_id,plan_id,work_order_id,status,applied_by,applied_at)
   VALUES(p_org,p_plan,p_ot,'active',a,now());
 END IF;
 -- Read each missing requirement and its inventory snapshot from one statement.
 -- Existing requirements are deliberately untouched, including prior progress.
 FOR m IN SELECT pm.canonical_product_id,pm.quantity_required,pm.notes,i.id AS inventory_id,i.quantity,i.snapshot_date,i.validation_status
 FROM public.maintenance_standard_job_plan_materials pm LEFT JOIN public.canonical_inventory_current i ON i.organization_id=p_org AND i.id=pm.canonical_product_id
 WHERE pm.organization_id=p_org AND pm.plan_id=p_plan
 AND NOT EXISTS(SELECT 1 FROM public.work_order_material_requirements r WHERE r.organization_id=p_org AND r.work_order_id=p_ot AND r.canonical_product_id=pm.canonical_product_id)
 ORDER BY pm.canonical_product_id FOR SHARE OF pm
 LOOP
   IF m.quantity_required<=0 OR m.quantity_required::text IN ('NaN','Infinity','-Infinity') OR m.inventory_id IS NULL
   OR m.snapshot_date IS NULL OR m.validation_status IS DISTINCT FROM 'valid'
   OR m.quantity IS NULL OR m.quantity<0 OR m.quantity::text IN ('NaN','Infinity','-Infinity')
   THEN RAISE EXCEPTION 'STANDARD_PLAN_MATERIAL_INVALID' USING ERRCODE='55000'; END IF;
   INSERT INTO public.work_order_material_requirements(organization_id,work_order_id,canonical_asset_id,canonical_product_id,quantity_required,quantity_available,quantity_shortage,status,notes,created_by)
   VALUES(p_org,p_ot,w.canonical_asset_id,m.canonical_product_id,m.quantity_required,m.quantity,
   greatest(0,m.quantity_required-m.quantity),CASE WHEN m.quantity_required>m.quantity THEN 'procurement_needed' ELSE 'covered' END,
   CASE WHEN coalesce(m.notes,'')<>'' THEN m.notes||' · Plan estándar '||p.plan_code ELSE 'Plan estándar '||p.plan_code END,a);
   n:=n+1;
 END LOOP;
 RETURN jsonb_build_object('createdRequirements',n);
END;$fn$;
REVOKE ALL ON FUNCTION public.motil_apply_standard_plan_preview_v1(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_apply_standard_plan_preview_v1(uuid,uuid,uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.motil_standard_plan_apply_preview_ready_v1()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $ready$
 SELECT false;
$ready$;
REVOKE ALL ON FUNCTION public.motil_standard_plan_apply_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_standard_plan_apply_preview_ready_v1() TO service_role;
COMMIT;

