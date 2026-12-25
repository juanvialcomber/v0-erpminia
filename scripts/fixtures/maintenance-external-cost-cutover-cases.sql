DO $mb12$
DECLARE org uuid:='00000000-0000-0000-0000-000000005001'; actor uuid:='00000000-0000-0000-0000-000000005002'; head_actor uuid:='00000000-0000-0000-0000-000000005007'; a uuid:='00000000-0000-0000-0000-000000005011'; b uuid:='00000000-0000-0000-0000-000000005012'; c uuid:='00000000-0000-0000-0000-000000005013'; d uuid:='00000000-0000-0000-0000-000000005014'; data jsonb; n int;
BEGIN
 SET LOCAL ROLE service_role;PERFORM set_config('mb09.actor',actor::text,true);
 PERFORM set_config('mb09.actor',head_actor::text,true);
 BEGIN PERFORM public.motil_add_external_service_preview_v1(org,a,'Proveedor QA','Servicio QA',NULL,current_date,300,'approved',NULL); RAISE EXCEPTION 'cross workshop passed'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_WORKSHOP_DENIED' THEN RAISE; END IF; END;
 data:=public.motil_add_external_service_preview_v1(org,b,'Proveedor QA','Servicio QA',NULL,current_date,200,'approved',NULL);
 IF data->>'created_by'<>head_actor::text OR (SELECT total_cost FROM public.get_work_order_cost_summary(org,b))<>200 THEN RAISE EXCEPTION 'canonical amount mismatch'; END IF;
 PERFORM set_config('mb09.actor',actor::text,true);
 data:=public.motil_add_external_service_preview_v1(org,a,'Proveedor QA','Servicio QA',NULL,current_date,300,'approved',NULL);
 IF (SELECT total_cost FROM public.get_work_order_cost_summary(org,a)) IS NOT NULL OR (SELECT external_cost FROM maintenance_work_orders WHERE id=a)<>300 THEN RAISE EXCEPTION 'equal legacy conflict lost'; END IF;
 IF (SELECT total_cost FROM public.get_work_order_cost_summary(org,c))<>29 OR (SELECT total_cost FROM public.get_work_order_cost_summary(org,d)) IS NOT NULL THEN RAISE EXCEPTION 'snapshot fallback incorrect'; END IF;
 BEGIN INSERT INTO work_order_external_services(organization_id,work_order_id,amount) VALUES(org,b,1); RAISE EXCEPTION 'direct insert passed'; EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
 BEGIN UPDATE maintenance_work_orders SET external_cost=0 WHERE id=a; RAISE EXCEPTION 'legacy change passed'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LEGACY_EXTERNAL_PROVENANCE_REQUIRED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_add_external_service_preview_v1(org,c,'Proveedor QA','Servicio QA',NULL,current_date,1,'approved',NULL); RAISE EXCEPTION 'terminal add passed'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_add_external_service_preview_v1(org,b,'Proveedor QA','Servicio QA',NULL,current_date,-1,'approved',NULL); RAISE EXCEPTION 'negative add passed'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 RESET ROLE;
 IF (SELECT count(*) FROM work_order_closure_cost_snapshots)<>2 OR (SELECT sum(total_cost) FROM work_order_closure_cost_snapshots)<>44 THEN RAISE EXCEPTION 'snapshot changed'; END IF;
 IF (SELECT work_order_cost FROM intelligence.cost_center_financials WHERE cost_center_code='M1') IS NOT NULL OR (SELECT operational_cost FROM intelligence.cost_center_financials WHERE cost_center_code='M1') IS NOT NULL OR (SELECT budget_available FROM intelligence.cost_center_financials WHERE cost_center_code='M1') IS NOT NULL OR (SELECT financial_status FROM intelligence.cost_center_financials WHERE cost_center_code='M1')<>'unresolved_work_order_costs' THEN RAISE EXCEPTION 'fake financial aggregate'; END IF;
 IF (SELECT unresolved_work_order_count FROM intelligence.finance_overview WHERE organization_id=org)<>2 OR (SELECT total_operational_cost FROM intelligence.finance_overview WHERE organization_id=org) IS NOT NULL OR (SELECT total_budget_available FROM intelligence.finance_overview WHERE organization_id=org) IS NOT NULL THEN RAISE EXCEPTION 'organization aggregate swallowed unknown'; END IF;
 IF (SELECT count(*) FROM work_order_events WHERE event_type='external_service_recorded' AND actor_id IN (actor,head_actor))<>2 THEN RAISE EXCEPTION 'missing provenance'; END IF;
 RAISE NOTICE 'MB12_NATIVE_CASES_PASS';
END;
$mb12$;

SELECT 'MB12_NATIVE_CASES_PASS' AS marker WHERE (SELECT count(*) FROM work_order_events WHERE event_type='external_service_recorded')=2;

