-- Production photo commit writer: enables assigned mechanic photo uploads in production
-- without requiring the isolated preview environment. Photos are optional at close.
-- Function body matches docs/production/sql/maintenance-photo-writer-v2.review.sql.
CREATE OR REPLACE FUNCTION public.motil_commit_work_order_photo_v2(
 p_org uuid,p_ot uuid,p_evidence_id uuid,p_storage_path text,p_file_name text,p_mime_type text,
 p_size_bytes bigint,p_notes text,p_captured_at timestamptz,p_upload_path text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $photo$
DECLARE w public.maintenance_work_orders%ROWTYPE; p public.profiles%ROWTYPE; a uuid; people_ids uuid[]; allowed boolean;
 e public.work_order_evidence_files%ROWTYPE; extension text; expected_mime text; captured timestamptz; stamp timestamptz;
BEGIN
 SELECT * INTO w FROM public.maintenance_work_orders WHERE organization_id=p_org AND id=p_ot FOR UPDATE;
 IF NOT FOUND OR w.created_by IS NULL THEN RAISE EXCEPTION 'CLOSE_ORDER_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 a:=public.current_application_user_id();
 SELECT * INTO p FROM public.profiles WHERE organization_id=p_org AND id=a AND lower(coalesce(status,'active'))='active' FOR SHARE;
 IF NOT FOUND OR a IS NULL THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT array_agg(q.id) INTO people_ids FROM (SELECT pe.id FROM public.people pe WHERE pe.organization_id=p_org AND pe.employment_status='active'
   AND (pe.profile_id=a OR pe.profile_id IN (SELECT l.profile_id FROM public.auth_profile_identity_links l WHERE l.auth_user_id=a)) ORDER BY pe.id LIMIT 2 FOR SHARE) q;
 allowed:=coalesce(cardinality(people_ids)=1 AND w.assigned_person_id=people_ids[1],false)
   OR (p.role IS DISTINCT FROM 'tecnico' AND (p.role IN ('admin','superadmin','super_admin') OR EXISTS(SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=p.cargo_id AND rm.module_key='mant_operaciones' AND rm.access_level='ED')));
 IF allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'CLOSE_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 -- Workshop scope is additionally enforced by getOrganizationContext before
 -- signed upload and commit. Only service-role callers may use this function.
 extension:=lower(substring(p_file_name FROM '\.([A-Za-z0-9]+)$'));
 expected_mime:=CASE extension WHEN 'jpg' THEN 'image/jpeg' WHEN 'jpeg' THEN 'image/jpeg' WHEN 'png' THEN 'image/png' WHEN 'webp' THEN 'image/webp' WHEN 'heic' THEN 'image/heic' WHEN 'heif' THEN 'image/heif' END;
 IF p_evidence_id IS NULL OR expected_mime IS NULL OR p_mime_type IS DISTINCT FROM expected_mime OR
    p_storage_path IS DISTINCT FROM p_org::text||'/'||p_ot::text||'/'||p_evidence_id::text||'.'||extension OR
    p_size_bytes IS NULL OR p_size_bytes<1 OR p_size_bytes>12582912 OR p_upload_path IS NULL OR p_upload_path NOT IN ('signed_direct','server_fallback') THEN
   RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023';
 END IF;
 SELECT * INTO e FROM public.work_order_evidence_files WHERE id=p_evidence_id;
 IF FOUND THEN
   IF e.organization_id IS DISTINCT FROM p_org OR e.work_order_id IS DISTINCT FROM p_ot OR e.created_by IS DISTINCT FROM a
      OR e.storage_bucket IS DISTINCT FROM 'maintenance-work-order-evidence' OR e.storage_path IS DISTINCT FROM p_storage_path
      OR e.file_name IS DISTINCT FROM p_file_name OR e.mime_type IS DISTINCT FROM p_mime_type OR e.size_bytes IS DISTINCT FROM p_size_bytes
      OR e.notes IS DISTINCT FROM p_notes OR (p_captured_at IS NOT NULL AND e.captured_at IS DISTINCT FROM p_captured_at)
      OR NOT EXISTS(SELECT 1 FROM public.work_order_events ev WHERE ev.organization_id=p_org AND ev.work_order_id=p_ot AND ev.event_type='execution_evidence_added' AND ev.actor_id=a AND ev.source_table='public.work_order_evidence_files' AND ev.source_record_id=e.id::text) THEN
     RAISE EXCEPTION 'CLOSE_PHOTO_REQUEST_CONFLICT' USING ERRCODE='55000';
   END IF;
   RETURN jsonb_build_object('evidence',to_jsonb(e),'duplicate',true);
 END IF;
 IF coalesce(w.status,'') NOT IN ('open','assigned','pending','planned','in_progress','paused') THEN RAISE EXCEPTION 'CLOSE_ORDER_NOT_IN_PROGRESS' USING ERRCODE='55000'; END IF;
 stamp:=clock_timestamp(); captured:=coalesce(p_captured_at,stamp);
 IF captured>stamp+interval '5 minutes' OR captured<stamp-interval '30 days' THEN RAISE EXCEPTION 'CLOSE_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.work_order_evidence_files(id,organization_id,work_order_id,evidence_type,storage_bucket,storage_path,file_name,mime_type,size_bytes,notes,captured_at,created_by,created_at)
 VALUES(p_evidence_id,p_org,p_ot,'photo','maintenance-work-order-evidence',p_storage_path,p_file_name,p_mime_type,p_size_bytes,p_notes,captured,a,stamp) RETURNING * INTO e;
 INSERT INTO public.work_order_events(organization_id,work_order_id,canonical_asset_id,event_type,event_at,actor_id,source_table,source_record_id,summary,payload)
 VALUES(p_org,p_ot,w.canonical_asset_id,'execution_evidence_added',stamp,a,'public.work_order_evidence_files',p_evidence_id::text,'Evidencia fotográfica de ejecución agregada',jsonb_build_object('evidence_id',p_evidence_id,'mime_type',p_mime_type,'size_bytes',p_size_bytes,'upload_path',p_upload_path));
 RETURN jsonb_build_object('evidence',to_jsonb(e),'duplicate',false);
END;$photo$;
REVOKE ALL ON FUNCTION public.motil_commit_work_order_photo_v2(uuid,uuid,uuid,text,text,text,bigint,text,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_commit_work_order_photo_v2(uuid,uuid,uuid,text,text,text,bigint,text,timestamptz,text) TO service_role;
