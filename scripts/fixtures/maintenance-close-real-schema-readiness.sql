CREATE VIEW public.work_order_close_readiness_v2 AS SELECT wo.id,
 lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.root_cause), ''::text) = ''::text AS missing_root_cause,
 lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.preventive_actions), ''::text) = ''::text AS missing_preventive_actions,
 CASE WHEN lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.root_cause), ''::text) = ''::text THEN 'record_root_cause'
 WHEN lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.preventive_actions), ''::text) = ''::text THEN 'record_preventive_actions' ELSE 'close' END AS next_action,
 (lower(COALESCE(wo.work_type, ''::text)) = 'general'::text OR COALESCE(TRIM(BOTH FROM wo.root_cause), ''::text) <> ''::text)
 AND (lower(COALESCE(wo.work_type, ''::text)) = 'general'::text OR COALESCE(TRIM(BOTH FROM wo.preventive_actions), ''::text) <> ''::text) AS ready_to_close
 FROM public.maintenance_work_orders wo LEFT JOIN public.maintenance_work_orders other ON false;

