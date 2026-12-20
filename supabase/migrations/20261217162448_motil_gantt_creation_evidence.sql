-- Additive: historical commitments keep NULL; no backfill from current records.
-- The existing ledger is service-role only. A capture and its commitment share one INSERT.
ALTER TABLE public.motil_operational_commitments ADD COLUMN gantt_creation_evidence jsonb;

CREATE FUNCTION public.motil_guard_gantt_creation_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  evidence jsonb := NEW.gantt_creation_evidence;
  total bigint;
  captured timestamptz;
  recorded_day text;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF evidence IS DISTINCT FROM OLD.gantt_creation_evidence OR
       (evidence IS NOT NULL AND
          ROW(NEW.organization_id,NEW.source_reference,NEW.created_at,NEW.created_by_profile_id)
          IS DISTINCT FROM ROW(OLD.organization_id,OLD.source_reference,OLD.created_at,OLD.created_by_profile_id)) THEN
      RAISE EXCEPTION 'Gantt creation evidence cannot be changed' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;

  IF evidence IS NULL THEN RETURN NEW; END IF;
  IF jsonb_typeof(evidence) IS DISTINCT FROM 'object'
     OR evidence - ARRAY['version','code','day','capturedAt','total','ids'] <> '{}'::jsonb
     OR evidence->'version' IS DISTINCT FROM '1'::jsonb
     OR jsonb_typeof(evidence->'total') IS DISTINCT FROM 'number'
     OR COALESCE(evidence->>'total','') !~ '^[1-9][0-9]{0,15}$'
     OR jsonb_typeof(evidence->'ids') IS DISTINCT FROM 'array'
     OR jsonb_typeof(evidence->'capturedAt') IS DISTINCT FROM 'string'
     OR jsonb_typeof(evidence->'day') IS DISTINCT FROM 'string'
     OR jsonb_typeof(evidence->'code') IS DISTINCT FROM 'string'
     OR evidence->>'code' NOT IN ('ot-overdue','materials-purchase','credentials-expired',
       'credentials-expiring','competencies-expired','training-overdue','contract-progress','contract-file','contract-review') THEN
    RAISE EXCEPTION 'Invalid Gantt creation evidence' USING ERRCODE='23514';
  END IF;
  total := (evidence->>'total')::bigint;
  captured := (evidence->>'capturedAt')::timestamptz;
  recorded_day := to_char(captured AT TIME ZONE 'America/Santiago','YYYY-MM-DD');
  IF total>9007199254740991 OR NOT isfinite(captured)
     OR recorded_day IS DISTINCT FROM evidence->>'day'
     OR recorded_day IS DISTINCT FROM to_char(NEW.created_at AT TIME ZONE 'America/Santiago','YYYY-MM-DD')
     OR NEW.source_reference IS DISTINCT FROM ('gantt-review:'||(evidence->>'code')||':'||recorded_day)
     OR jsonb_array_length(evidence->'ids') <> least(50,total)
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(evidence->'ids') AS e(value)
        WHERE jsonb_typeof(value)<>'string' OR (value#>>'{}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR (SELECT count(DISTINCT id) FROM jsonb_array_elements_text(evidence->'ids') AS e(id)) <> least(50,total) THEN
    RAISE EXCEPTION 'Gantt creation evidence does not match its commitment' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.motil_guard_gantt_creation_evidence() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.motil_guard_gantt_creation_evidence() TO service_role;

CREATE TRIGGER trg_motil_guard_gantt_creation_evidence
 BEFORE INSERT OR UPDATE ON public.motil_operational_commitments
 FOR EACH ROW EXECUTE FUNCTION public.motil_guard_gantt_creation_evidence();

COMMENT ON COLUMN public.motil_operational_commitments.gantt_creation_evidence IS
  'Immutable creation-time source count and up to 50 source UUIDs; NULL for commitments without a capture.';
NOTIFY pgrst, 'reload schema';
