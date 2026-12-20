-- Independent, immutable management review of an exact Gantt closure event.
-- No existing data is modified. A reopened commitment invalidates a prior receipt for the current state.
CREATE TABLE IF NOT EXISTS public.motil_gantt_closure_verifications (
  closure_event_id bigint PRIMARY KEY REFERENCES public.motil_operational_commitment_events(id),
  commitment_id uuid NOT NULL REFERENCES public.motil_operational_commitments(id),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  reviewer_profile_id uuid NOT NULL REFERENCES public.profiles(id),
  evidence_reference text NOT NULL CHECK (length(btrim(evidence_reference)) BETWEEN 5 AND 1000),
  review_note text NOT NULL CHECK (length(btrim(review_note)) BETWEEN 10 AND 2000),
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS motil_gantt_verification_org_idx ON public.motil_gantt_closure_verifications(organization_id,commitment_id);
ALTER TABLE public.motil_gantt_closure_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.motil_gantt_closure_verifications FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.motil_gantt_closure_verifications TO service_role;

CREATE OR REPLACE FUNCTION public.motil_verify_gantt_closure(
  p_organization_id uuid, p_commitment_id uuid, p_closure_event_id bigint,
  p_reviewer_profile_id uuid, p_evidence_reference text, p_review_note text
) RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  task public.motil_operational_commitments%ROWTYPE;
  closure public.motil_operational_commitment_events%ROWTYPE;
BEGIN
  SELECT * INTO task FROM public.motil_operational_commitments
    WHERE id=p_commitment_id AND organization_id=p_organization_id FOR UPDATE;
  IF NOT FOUND OR task.source_reference NOT LIKE 'gantt-review:%' OR task.status <> 'done' THEN
    RAISE EXCEPTION 'Gantt closure no longer current' USING ERRCODE='P0001';
  END IF;
  SELECT * INTO closure FROM public.motil_operational_commitment_events
    WHERE commitment_id=task.id AND organization_id=p_organization_id ORDER BY id DESC LIMIT 1;
  IF NOT FOUND OR closure.id<>p_closure_event_id OR closure.status<>'done'
     OR closure.actor_profile_id IS NULL OR closure.actor_profile_id=p_reviewer_profile_id
     OR task.assignee_profile_id=p_reviewer_profile_id
     OR length(btrim(coalesce(closure.resolution_note,'')))<8 THEN
    RAISE EXCEPTION 'Closure has changed or lacks independent review' USING ERRCODE='P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_reviewer_profile_id
      AND organization_id=p_organization_id AND status='active' AND role IN ('admin','superadmin')) THEN
    RAISE EXCEPTION 'Reviewer not authorized' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.motil_gantt_closure_verifications
    (closure_event_id,commitment_id,organization_id,reviewer_profile_id,evidence_reference,review_note)
  VALUES (closure.id,task.id,p_organization_id,p_reviewer_profile_id,btrim(p_evidence_reference),btrim(p_review_note));
  RETURN closure.id;
END;
$$;
REVOKE ALL ON FUNCTION public.motil_verify_gantt_closure(uuid,uuid,bigint,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.motil_verify_gantt_closure(uuid,uuid,bigint,uuid,text,text) TO service_role;
