-- Human assignment changes preserve the old due date and owner for historical reporting.
-- No existing records are changed by this migration.
CREATE TABLE IF NOT EXISTS public.motil_gantt_assignment_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 commitment_id uuid NOT NULL REFERENCES public.motil_operational_commitments(id),
 actor_profile_id uuid NOT NULL REFERENCES public.profiles(id),
 previous_assignee uuid NOT NULL REFERENCES public.profiles(id),
 new_assignee uuid NOT NULL REFERENCES public.profiles(id),
 previous_due_date date,
 new_due_date date NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS motil_gantt_assignment_history_org_idx ON public.motil_gantt_assignment_history(organization_id,commitment_id,id);
ALTER TABLE public.motil_gantt_assignment_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.motil_gantt_assignment_history FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.motil_gantt_assignment_history TO service_role;
GRANT USAGE,SELECT ON SEQUENCE public.motil_gantt_assignment_history_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.motil_change_gantt_assignment(
 p_org uuid,p_commitment uuid,p_actor uuid,p_assignee uuid,p_due date,p_reason text,p_expected_updated_at timestamptz
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 task public.motil_operational_commitments%ROWTYPE;
 profile public.profiles%ROWTYPE;
 target_module text;
 change_id bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_actor AND organization_id=p_org AND status='active' AND role IN ('admin','superadmin')) THEN
   RAISE EXCEPTION 'Management permissions required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO task FROM public.motil_operational_commitments WHERE id=p_commitment AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND OR task.source_reference NOT LIKE 'gantt-review:%' OR task.status='done' OR task.updated_at IS DISTINCT FROM p_expected_updated_at THEN
   RAISE EXCEPTION 'Assignment changed or closed' USING ERRCODE='P0001';
 END IF;
 IF p_due IS NULL OR p_due<(now() AT TIME ZONE 'America/Santiago')::date OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 1000 OR (task.assignee_profile_id=p_assignee AND task.due_date=p_due) THEN
   RAISE EXCEPTION 'Invalid schedule' USING ERRCODE='P0001';
 END IF;
 SELECT * INTO profile FROM public.profiles WHERE id=p_assignee AND organization_id=p_org AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Assignee not active' USING ERRCODE='42501'; END IF;
 target_module:=CASE split_part(task.source_reference,':',2)
  WHEN 'ot-overdue' THEN 'mant_gerencial' WHEN 'materials-purchase' THEN 'bodega_inventario'
  WHEN 'credentials-expired' THEN 'rrhh' WHEN 'credentials-expiring' THEN 'rrhh' WHEN 'competencies-expired' THEN 'rrhh'
  WHEN 'training-overdue' THEN 'hse_capacitaciones' WHEN 'contract-progress' THEN 'legal_modulo'
  WHEN 'contract-file' THEN 'legal_modulo' WHEN 'contract-review' THEN 'legal_modulo' ELSE NULL END;
 IF target_module IS NULL OR NOT coalesce((profile.role IN ('admin','superadmin','super_admin') OR
   (target_module='rrhh' AND profile.role='manager') OR (target_module<>'rrhh' AND EXISTS(
     SELECT 1 FROM public.role_matrix m WHERE m.cargo_id=profile.cargo_id AND m.module_key=target_module AND m.access_level='ED'))),false) THEN
   RAISE EXCEPTION 'Assignee lacks module access' USING ERRCODE='42501';
 END IF;
 INSERT INTO public.motil_gantt_assignment_history(organization_id,commitment_id,actor_profile_id,previous_assignee,new_assignee,previous_due_date,new_due_date,reason)
 VALUES(p_org,task.id,p_actor,task.assignee_profile_id,p_assignee,task.due_date,p_due,btrim(p_reason)) RETURNING id INTO change_id;
 UPDATE public.motil_operational_commitments SET assignee_profile_id=p_assignee,due_date=p_due,updated_by_profile_id=p_actor,updated_at=now() WHERE id=task.id AND organization_id=p_org;
 RETURN change_id;
END;
$$;
REVOKE ALL ON FUNCTION public.motil_change_gantt_assignment(uuid,uuid,uuid,uuid,date,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.motil_change_gantt_assignment(uuid,uuid,uuid,uuid,date,text,timestamptz) TO service_role;
