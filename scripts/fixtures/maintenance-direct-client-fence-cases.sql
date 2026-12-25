-- MB-12 tests; exact candidate fence and existing gate loaded first.
DO $tests$
DECLARE n text; r text; obj regclass; a uuid:='00000000-0000-4000-8000-000000001201'; b uuid:='00000000-0000-4000-8000-000000001202'; org uuid:='00000000-0000-4000-8000-000000001211'; org_b uuid:='00000000-0000-4000-8000-000000001212';
BEGIN
 FOREACH n IN ARRAY ARRAY['maintenance_work_orders','maintenance_fluid_usage_records','maintenance_waste_records','work_order_events','work_order_labor_entries','work_order_parts','work_order_material_requirements','work_order_supply_needs','procurement_intake_requests','procurement_operational_orders','procurement_operational_order_lines','warehouse_stock','stock_movements','work_order_cost_summary','work_order_supply_chain_v1'] LOOP
   obj:=to_regclass('public.'||n);
   FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
     IF NOT has_table_privilege(r,obj,'SELECT') OR has_table_privilege(r,obj,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR (CASE WHEN current_setting('server_version_num')::integer>=170000 THEN has_table_privilege(r,obj,'MAINTAIN') ELSE false END) OR has_any_column_privilege(r,obj,'INSERT,UPDATE,REFERENCES') THEN RAISE EXCEPTION 'MB12 privilege incorrect % %',r,n; END IF;
   END LOOP;
   IF NOT (has_table_privilege('service_role',obj,'SELECT') AND has_table_privilege('service_role',obj,'INSERT') AND has_table_privilege('service_role',obj,'UPDATE') AND has_table_privilege('service_role',obj,'DELETE')) THEN RAISE EXCEPTION 'MB12 service ACL changed %',n;END IF;
 END LOOP;
 SET LOCAL ROLE authenticated;
 PERFORM set_config('mb12.tenant',org::text,true);
 IF (SELECT count(*) FROM public.maintenance_work_orders)<>1 OR NOT EXISTS(SELECT 1 FROM public.maintenance_work_orders WHERE id=a) OR EXISTS(SELECT 1 FROM public.maintenance_work_orders WHERE id=b) THEN RAISE EXCEPTION 'MB12 tenant read fence failed'; END IF;
 IF (SELECT count(*) FROM public.work_order_cost_summary)<>1 THEN RAISE EXCEPTION 'MB12 invoker view read fence failed';END IF;
 BEGIN UPDATE public.maintenance_work_orders SET root_cause='denied' WHERE id=a; RAISE EXCEPTION 'MB12 column grant survived';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.work_order_cost_summary SET status='completed' WHERE work_order_id=a; RAISE EXCEPTION 'MB12 updatable view survived';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.maintenance_fluid_usage_records VALUES(gen_random_uuid(),org,'new');RAISE EXCEPTION 'MB12 fluid write accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN DELETE FROM public.work_order_events WHERE work_order_id=a;RAISE EXCEPTION 'MB12 event delete accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.mb12_fixture_reviewed_finalizer(org,a);RAISE EXCEPTION 'MB12 auth finalizer accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RESET ROLE;
 SET LOCAL ROLE anon;
 BEGIN UPDATE public.work_order_cost_summary SET status='completed' WHERE work_order_id=a; RAISE EXCEPTION 'MB12 anonymous column view grant survived';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM public.maintenance_work_orders)<>0 THEN RAISE EXCEPTION 'MB12 anonymous RLS read became public';END IF;
 RESET ROLE;
 SET LOCAL ROLE service_role;
 UPDATE public.maintenance_work_orders SET root_cause='server-write-preserved' WHERE id=a;
 BEGIN UPDATE public.maintenance_work_orders SET status='completed' WHERE id=a;RAISE EXCEPTION 'MB12 direct service completion accepted';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_ATOMIC_RPC_REQUIRED' THEN RAISE;END IF;END;
 BEGIN UPDATE public.work_order_cost_summary SET status='completed' WHERE work_order_id=a;RAISE EXCEPTION 'MB12 direct service view completion accepted';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_ATOMIC_RPC_REQUIRED' THEN RAISE;END IF;END;
 BEGIN INSERT INTO public.maintenance_work_orders VALUES(gen_random_uuid(),org,'completed','direct service terminal insert');RAISE EXCEPTION 'MB12 direct service terminal insert accepted';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_ATOMIC_RPC_REQUIRED' THEN RAISE;END IF;END;
 BEGIN PERFORM public.close_work_order_safely(a);RAISE EXCEPTION 'MB12 legacy RPC still executable';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.mb12_fixture_reviewed_finalizer(org_b,a);RAISE EXCEPTION 'MB12 mixed scope accepted';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF public.mb12_fixture_reviewed_finalizer(org,a) IS DISTINCT FROM a THEN RAISE EXCEPTION 'MB12 authorized fixture finalizer failed';END IF;
 IF (SELECT status FROM public.maintenance_work_orders WHERE id=a)<>'completed' THEN RAISE EXCEPTION 'MB12 missing final state';END IF;
 -- Explicit residual: existing terminal trigger is not a freeze. Service direct same-status
 -- edits still work; separate service-side guard/receipt qualification remains mandatory.
 UPDATE public.maintenance_work_orders SET status='completed',root_cause='same-status residual' WHERE id=a;
 IF (SELECT root_cause FROM public.maintenance_work_orders WHERE id=a)<>'same-status residual' THEN RAISE EXCEPTION 'MB12 residual assumption changed';END IF;
 IF public.motil_atomic_close_preview_ready_v1() THEN RAISE EXCEPTION 'MB12 readiness unexpectedly enabled'; END IF;
 RESET ROLE;
 -- Trusted DB owner remains allowed to perform explicit historical import; do not
 -- infer app service role can import terminal OT without a dedicated approval lane.
 INSERT INTO public.maintenance_work_orders VALUES('00000000-0000-4000-8000-000000001203',org,'completed','owner-only fixture import');
 IF NOT EXISTS(SELECT 1 FROM public.maintenance_work_orders WHERE id='00000000-0000-4000-8000-000000001203') THEN RAISE EXCEPTION 'MB12 trusted owner import failed'; END IF;
 RAISE NOTICE 'MB12_FENCE_CASES_OK';
END;$tests$;

