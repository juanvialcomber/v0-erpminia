-- MB-12 REVIEW ONLY: direct client write fence for verified closure-related ACLs.
-- Not a migration. Do not apply to production or shared preview. Service writer
-- conversions, procurement/stock lifecycle, admin imports and authenticated QA remain pending.
BEGIN;
DO $fence$
DECLARE object_name text; object_id regclass; columns_sql text; r text;
        before_anon_select boolean; before_auth_select boolean; before_service boolean[];
        after_service boolean[]; supports_maintain boolean:=current_setting('server_version_num')::integer>=170000;
BEGIN
 FOREACH object_name IN ARRAY ARRAY['maintenance_work_orders','maintenance_fluid_usage_records','maintenance_waste_records','work_order_events','work_order_labor_entries','work_order_parts','work_order_material_requirements','work_order_supply_needs','procurement_intake_requests','procurement_operational_orders','procurement_operational_order_lines','warehouse_stock','stock_movements','work_order_cost_summary','work_order_supply_chain_v1']
 LOOP
   object_id:=to_regclass(format('public.%I',object_name));
   IF object_id IS NULL THEN RAISE EXCEPTION 'MB12_FENCE_SCHEMA_CHANGED: %',object_name; END IF;
   before_anon_select:=has_table_privilege('anon',object_id,'SELECT');
   before_auth_select:=has_table_privilege('authenticated',object_id,'SELECT');
   before_service:=ARRAY[has_table_privilege('service_role',object_id,'SELECT'),has_table_privilege('service_role',object_id,'INSERT'),has_table_privilege('service_role',object_id,'UPDATE'),has_table_privilege('service_role',object_id,'DELETE'),has_table_privilege('service_role',object_id,'TRUNCATE'),has_table_privilege('service_role',object_id,'REFERENCES'),has_table_privilege('service_role',object_id,'TRIGGER'),CASE WHEN supports_maintain THEN has_table_privilege('service_role',object_id,'MAINTAIN') ELSE false END];
   EXECUTE format('REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON TABLE public.%I FROM PUBLIC,anon,authenticated',object_name);
   IF supports_maintain THEN EXECUTE format('REVOKE MAINTAIN ON TABLE public.%I FROM PUBLIC,anon,authenticated',object_name); END IF;
   -- A later explicit column grant would otherwise survive a table-level revoke.
   SELECT string_agg(format('%I',attname),',' ORDER BY attnum) INTO columns_sql FROM pg_attribute WHERE attrelid=object_id AND attnum>0 AND NOT attisdropped;
   IF columns_sql IS NOT NULL THEN
     EXECUTE format('REVOKE INSERT(%s),UPDATE(%s),REFERENCES(%s) ON TABLE public.%I FROM PUBLIC,anon,authenticated',columns_sql,columns_sql,columns_sql,object_name);
   END IF;
   FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
     IF has_table_privilege(r,object_id,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR (CASE WHEN supports_maintain THEN has_table_privilege(r,object_id,'MAINTAIN') ELSE false END) OR has_any_column_privilege(r,object_id,'INSERT,UPDATE,REFERENCES') THEN
       RAISE EXCEPTION 'MB12_FENCE_PRIVILEGE_REMAINS: % / %',object_name,r;
     END IF;
   END LOOP;
   IF before_anon_select IS DISTINCT FROM has_table_privilege('anon',object_id,'SELECT') OR before_auth_select IS DISTINCT FROM has_table_privilege('authenticated',object_id,'SELECT') THEN
     RAISE EXCEPTION 'MB12_FENCE_CLIENT_READ_CHANGED: %',object_name;
   END IF;
   after_service:=ARRAY[has_table_privilege('service_role',object_id,'SELECT'),has_table_privilege('service_role',object_id,'INSERT'),has_table_privilege('service_role',object_id,'UPDATE'),has_table_privilege('service_role',object_id,'DELETE'),has_table_privilege('service_role',object_id,'TRUNCATE'),has_table_privilege('service_role',object_id,'REFERENCES'),has_table_privilege('service_role',object_id,'TRIGGER'),CASE WHEN supports_maintain THEN has_table_privilege('service_role',object_id,'MAINTAIN') ELSE false END];
   IF before_service IS DISTINCT FROM after_service THEN RAISE EXCEPTION 'MB12_FENCE_SERVICE_CHANGED: %',object_name; END IF;
 END LOOP;
END;$fence$;
-- The existing preview readiness function is deliberately false. A grant-only
-- fence is NOT a substitute for transactional service-side writers or RLS parity.
CREATE OR REPLACE FUNCTION public.motil_atomic_close_preview_ready_v1() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT false $$;
REVOKE ALL ON FUNCTION public.motil_atomic_close_preview_ready_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_atomic_close_preview_ready_v1() TO service_role;
COMMIT;

