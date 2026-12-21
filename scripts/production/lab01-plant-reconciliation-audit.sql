-- LAB-01 preflight only. Invoke with psql -v organization_id=<approved-org-uuid>.
-- Returns counts only; never returns document rows or changes an approval.
BEGIN READ ONLY;
WITH scope AS (
  SELECT :'organization_id'::uuid AS organization_id
), candidate AS (
  SELECT r.organization_id,r.message_id,r.attachment_id,r.table_index,r.row_index,
    r.review_queue,r.document_sample_date,r.whatsapp_sent_date_cl
  FROM public.motil_whatsapp_laboratory_review_priority_v2 r
  JOIN scope s USING (organization_id)
  WHERE r.source_family='planta_turno'
    AND r.review_queue IN ('validate_against_canonical_by_grain','await_newer_canonical_cutoff')
    AND r.approved_for_canonical_import IS FALSE
), normalized AS (
  SELECT c.*, n.shift_code
  FROM candidate c
  CROSS JOIN LATERAL (
    SELECT CASE WHEN count(*)=1 THEN max(
      CASE upper(trim(f.sample_context))
        WHEN 'A' THEN 'A' WHEN 'TURNO A' THEN 'A'
        WHEN 'B' THEN 'B' WHEN 'TURNO B' THEN 'B'
      END
    ) END AS shift_code
    FROM public.motil_whatsapp_laboratory_numeric_candidates_v1 f
    WHERE f.organization_id=c.organization_id AND f.message_id=c.message_id
      AND f.attachment_id=c.attachment_id AND f.table_index=c.table_index AND f.row_index=c.row_index
      AND f.source_family='planta_turno' AND f.measurement_kind='ley_cabeza_pct'
  ) n
), observed AS (
  SELECT c.*, m.turns, m.with_grade
  FROM normalized c
  CROSS JOIN LATERAL (
    SELECT count(*) AS turns,count(*) FILTER (WHERE d.head_grade IS NOT NULL) AS with_grade
    FROM public.production_metallurgy_deterministic_v2 d
    WHERE d.organization_id=c.organization_id AND d.operation_date=c.document_sample_date
      AND upper(trim(d.shift_code))=c.shift_code
  ) m
), assessed AS (
  SELECT review_queue,
    CASE
      WHEN document_sample_date IS NULL OR whatsapp_sent_date_cl IS NULL THEN 'missing_document_or_send_date'
      WHEN document_sample_date>whatsapp_sent_date_cl THEN 'chronology_conflict'
      WHEN shift_code IS NULL THEN 'unverified_shift'
      WHEN turns=0 THEN 'no_canonical_turn'
      WHEN turns>1 THEN 'ambiguous_canonical_turn'
      WHEN with_grade=0 THEN 'canonical_turn_without_head_grade'
      ELSE 'comparison_possible_not_approved'
    END AS outcome
  FROM observed
), summary AS (
  SELECT review_queue,outcome,count(*) AS candidate_rows
  FROM assessed
  GROUP BY review_queue,outcome
)
SELECT review_queue,outcome,candidate_rows FROM summary ORDER BY 1,2;
ROLLBACK;
