-- For scheduled preventive work, cause and preventive action are optional.
-- Preserve every other guard and require the expected live definitions.
DO $migration$
DECLARE
  def text;
  field text;
  old_guard text := $guard$lower(coalesce(v_wo.work_type, '')) <> 'general' and coalesce(trim(v_wo.FIELD), '') = ''$guard$;
  new_guard text := $guard$lower(coalesce(v_wo.work_type, '')) <> 'general' and not (lower(coalesce(v_wo.work_type, '')) in ('preventive', 'preventivo') and v_wo.scheduled_date is not null) and coalesce(trim(v_wo.FIELD), '') = ''$guard$;
  v_original text;
  v_options text[];
  source text;
  target text;
BEGIN
  def := pg_get_functiondef('public.close_work_order_safely(uuid)'::regprocedure);
  FOREACH field IN ARRAY ARRAY['root_cause', 'preventive_actions'] LOOP
    source := replace(old_guard, 'FIELD', field);
    target := replace(new_guard, 'FIELD', field);
    IF length(def) - length(replace(def, source, '')) <> length(source) THEN
      RAISE EXCEPTION 'Unexpected close guard for %', field;
    END IF;
    def := replace(def, source, target);
  END LOOP;
  EXECUTE def;

  SELECT reloptions INTO v_options FROM pg_class WHERE oid='public.work_order_close_readiness_v2'::regclass;
  v_original := pg_get_viewdef('public.work_order_close_readiness_v2'::regclass, true);
  def := v_original;
  FOREACH field IN ARRAY ARRAY['root_cause', 'preventive_actions'] LOOP
    source := format($view$lower(COALESCE(wo.work_type, ''::text)) <> 'general'::text AND COALESCE(TRIM(BOTH FROM wo.%I), ''::text) = ''::text$view$, field);
    target := replace(source, ' AND COALESCE(TRIM', $view$ AND NOT (lower(COALESCE(wo.work_type, ''::text)) IN ('preventive', 'preventivo') AND wo.scheduled_date IS NOT NULL) AND COALESCE(TRIM$view$);
    IF length(def) - length(replace(def, source, '')) <> 2 * length(source) THEN
      RAISE EXCEPTION 'Unexpected readiness flags for %', field;
    END IF;
    def := replace(def, source, target);
    source := format($view$lower(COALESCE(wo.work_type, ''::text)) = 'general'::text OR COALESCE(TRIM(BOTH FROM wo.%I), ''::text) <> ''::text$view$, field);
    target := replace(source, ' OR COALESCE(TRIM', $view$ OR (lower(COALESCE(wo.work_type, ''::text)) IN ('preventive', 'preventivo') AND wo.scheduled_date IS NOT NULL) OR COALESCE(TRIM$view$);
    IF length(def) - length(replace(def, source, '')) <> length(source) THEN
      RAISE EXCEPTION 'Unexpected readiness requirement for %', field;
    END IF;
    def := replace(def, source, target);
  END LOOP;
  EXECUTE 'CREATE OR REPLACE VIEW public.work_order_close_readiness_v2'
    || COALESCE(' WITH (' || array_to_string(v_options, ',') || ')', '') || ' AS ' || def;
END
$migration$;

create function public.motil_scheduled_preventive_close_ready_v1()
returns boolean language sql stable security invoker set search_path = '' as $$ select true $$;
revoke all on function public.motil_scheduled_preventive_close_ready_v1() from public, anon, authenticated;
grant execute on function public.motil_scheduled_preventive_close_ready_v1() to service_role;
