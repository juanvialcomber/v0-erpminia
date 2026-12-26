-- MB-11 REVIEW ONLY. Guarded writer; do NOT disable mirror in production.
BEGIN;
CREATE OR REPLACE FUNCTION public.motil_add_external_service_preview_v1(
 p_org uuid,p_ot uuid,p_provider text,p_description text,p_document text,p_service_date date,p_amount numeric,p_status text,p_notes text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $external$
DECLARE actor uuid; s public.work_order_external_services%ROWTYPE; asset uuid; p public.profiles%ROWTYPE;
BEGIN
 actor:=public.motil_lock_execution_writer_v1(p_org,p_ot);
 SELECT * INTO STRICT p FROM public.profiles WHERE organization_id=p_org AND id=actor FOR SHARE;
 IF NOT (coalesce(p.role IN ('admin','superadmin','super_admin'),false) OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')) THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 -- Never write while the legacy mirror can overwrite independent provenance.
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t WHERE t.tgrelid='public.work_order_external_services'::regclass AND t.tgname='trg_sync_work_order_external_cost' AND t.tgenabled<>'D')
 THEN RAISE EXCEPTION 'EXTERNAL_COST_CUTOVER_REQUIRED' USING ERRCODE='55000'; END IF;
 IF nullif(btrim(p_provider),'') IS NULL OR nullif(btrim(p_description),'') IS NULL OR p_amount IS NULL OR p_amount<0 OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_status IS NULL OR p_status NOT IN ('pending','approved','completed') OR p_service_date IS NULL OR NOT isfinite(p_service_date)
 THEN RAISE EXCEPTION 'EXTERNAL_SERVICE_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.work_order_external_services(organization_id,work_order_id,provider_name,service_description,document_number,service_date,amount,status,notes,created_by)
 VALUES(p_org,p_ot,btrim(p_provider),btrim(p_description),nullif(btrim(p_document),''),p_service_date,p_amount,p_status,p_notes,actor) RETURNING * INTO s;
 SELECT canonical_asset_id INTO asset FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,asset,'external_service_recorded',actor,'work_order_external_services',s.id::text,'Servicio externo registrado',jsonb_build_object('service_id',s.id,'amount',s.amount,'status',s.status));
 RETURN to_jsonb(s);
END;$external$;
REVOKE ALL ON FUNCTION public.motil_add_external_service_preview_v1(uuid,uuid,text,text,text,date,numeric,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_add_external_service_preview_v1(uuid,uuid,text,text,text,date,numeric,text,text) TO service_role;
COMMIT;
