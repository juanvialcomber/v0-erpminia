DO $parts$
DECLARE o uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); wo uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid(); prod uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); partid uuid:=gen_random_uuid(); result jsonb; before jsonb;
BEGIN
 INSERT INTO profiles(id,organization_id,role,status) VALUES(a,o,'admin','active');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,canonical_asset_id,work_type,status,timer_status,actual_duration_hours) VALUES(wo,o,a,asset,'general','completed','idle',1),(other,o,a,asset,'general','in_progress','idle',1);
 INSERT INTO warehouse_stock(id,organization_id,part_code,part_name,quantity_on_hand,quantity_reserved,unit_cost) VALUES(st,o,'fixture','Fixture',5,0,12);
 INSERT INTO work_order_parts(id,organization_id,work_order_id,canonical_asset_id,canonical_product_id,warehouse_stock_id,quantity_requested,quantity_issued,unit_cost,status) VALUES(partid,o,wo,asset,prod,st,4,4,12,'issued');
 INSERT INTO work_order_closure_cost_snapshots(organization_id,work_order_id,closure_sequence,canonical_asset_id,parts_cost,labor_cost,external_services_cost,legacy_external_cost,effective_external_cost,procurement_currency_count,total_cost,external_cost_basis,closed_by,closed_at) VALUES(o,wo,1,asset,48,0,0,0,0,0,48,'none',a,clock_timestamp());
 SELECT to_jsonb(s) INTO before FROM work_order_closure_cost_snapshots s WHERE work_order_id=wo;
 SET LOCAL ROLE service_role;PERFORM set_config('mb09.actor',a::text,true);
 BEGIN PERFORM public.motil_execution_part_preview_v1(o,other,partid,'install_part',1,NULL); RAISE EXCEPTION 'cross-order part accepted'; EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_ORDER_SCOPE_DENIED' THEN RAISE; END IF; END;
 PERFORM set_config('mb10.event_fault','part_installed',true);
 BEGIN PERFORM public.motil_execution_part_preview_v1(o,wo,partid,'install_part',1,NULL); RAISE EXCEPTION 'expected rollback'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE; END IF; END;
 PERFORM set_config('mb10.event_fault','',true);
 IF (SELECT quantity_installed FROM work_order_parts WHERE id=partid)<>0 THEN RAISE EXCEPTION 'partial install'; END IF;
 result:=public.motil_execution_part_preview_v1(o,wo,partid,'install_part',2,NULL);
 IF (result->>'quantity_installed')::int<>2 THEN RAISE EXCEPTION 'postclose install broken'; END IF;
 result:=public.motil_execution_part_preview_v1(o,wo,partid,'return_part',1,NULL);
 IF (result->>'quantity_returned')::int<>1 OR (SELECT quantity_on_hand FROM warehouse_stock WHERE id=st)<>6 THEN RAISE EXCEPTION 'postclose return broken'; END IF;
 -- The legacy explicit-OT return overload is independently exercised.
 PERFORM public.return_work_order_part(o,wo,partid,1,NULL);
 IF (SELECT quantity_returned FROM work_order_parts WHERE id=partid)<>2 OR (SELECT quantity_on_hand FROM warehouse_stock WHERE id=st)<>7 THEN RAISE EXCEPTION 'explicit-OT return broken'; END IF;
 IF (SELECT count(*) FROM stock_movements WHERE work_order_id=wo)<>2 OR (SELECT to_jsonb(s) FROM work_order_closure_cost_snapshots s WHERE work_order_id=wo) IS DISTINCT FROM before THEN RAISE EXCEPTION 'stock or cost snapshot changed incorrectly'; END IF;
 RESET ROLE;
 IF has_function_privilege('authenticated','public.motil_execution_part_preview_v1(uuid,uuid,uuid,text,integer,text)','execute') THEN RAISE EXCEPTION 'part wrapper exposed'; END IF;
END;$parts$;
