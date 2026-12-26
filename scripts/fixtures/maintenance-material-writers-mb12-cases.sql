
DO $$ DECLARE v_uuid uuid; tmp jsonb; BEGIN
 v_uuid:=issue_work_order_part(fx(101),fx(51),2,'before start');
 ASSERT (SELECT quantity_issued=2 AND unit_cost=7.25 AND status='issued' FROM work_order_parts WHERE id=v_uuid);
 ASSERT (SELECT quantity_on_hand=48 AND quantity_reserved=0 FROM warehouse_stock WHERE id=fx(51));
 ASSERT (SELECT performed_by=fx(21) AND total_cost=14.50 AND work_order_id=fx(101) FROM stock_movements WHERE reference_id=fx(101));
 BEGIN PERFORM issue_work_order_part(fx(201),fx(53),1,null); RAISE EXCEPTION 'expected_foreign_fail'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%Sin acceso%'; END;
 BEGIN PERFORM issue_work_order_part(fx(101),fx(51),1000,null); RAISE EXCEPTION 'expected_stock_fail'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%Stock disponible insuficiente%'; END;
 RAISE WARNING 'PASS: direct issue prestart, quantity, unit cost, actor, tenant, insufficient stock';
END $$;
DO $$ DECLARE result jsonb; BEGIN
 -- Direct issue writes quantity_reserved=quantity_issued in an ISSUED row; it is not an active reservation.
 -- Requirement 5 minus 2 issued should reserve 3, not 1.
 INSERT INTO work_order_material_requirements(organization_id,work_order_id,canonical_asset_id,canonical_product_id,quantity_required) VALUES(fx(1),fx(101),fx(61),fx(41),5);
 result:=reserve_available_materials_to_work_order_v1(fx(1),fx(101));
 ASSERT (result->>'units_reserved')::int=3, format('expected 3 remaining; got %s',result);
 ASSERT (SELECT SUM(quantity_reserved)=3 FROM work_order_parts WHERE work_order_id=fx(101) AND status='reserved');
 ASSERT (SELECT quantity_on_hand=48 AND quantity_reserved=3 FROM warehouse_stock WHERE id=fx(51));
 result:=reserve_available_materials_to_work_order_v1(fx(1),fx(101)); ASSERT (result->>'units_reserved')::int=0;
 ASSERT (SELECT quantity_reserved=3 FROM warehouse_stock WHERE id=fx(51));
 RAISE WARNING 'PASS: reservation excludes already issued legacy quantity; replay no duplicate stock';
END $$;
DO $$ DECLARE result jsonb; n int; BEGIN
 INSERT INTO work_order_material_requirements(organization_id,work_order_id,canonical_asset_id,canonical_product_id,quantity_required) VALUES(fx(1),fx(102),fx(61),fx(42),3);
 result:=reserve_available_materials_to_work_order_v1(fx(1),fx(102)); ASSERT (result->>'units_reserved')::int=3;
 result:=issue_available_materials_to_work_order_v2(fx(1),fx(102)); ASSERT (result->>'units_issued')::int=3;
 ASSERT (SELECT quantity_on_hand=17 AND quantity_reserved=0 FROM warehouse_stock WHERE id=fx(52));
 ASSERT (SELECT quantity_available=3 AND quantity_shortage=0 AND status='covered' FROM work_order_material_requirements WHERE work_order_id=fx(102));
 ASSERT (SELECT status='covered' FROM work_order_supply_needs WHERE work_order_id=fx(102));
 result:=issue_available_materials_to_work_order_v2(fx(1),fx(102)); ASSERT (result->>'units_issued')::int=0;
 ASSERT (SELECT count(*)=1 FROM stock_movements WHERE reference_id=fx(102));
 SELECT count(*) INTO n FROM work_order_events WHERE work_order_id=fx(102) AND event_type='materials_issued'; ASSERT n=1,format('zero-issue retry wrote %s issue events',n);
 RAISE WARNING 'PASS: bulk issue prestart, refresh, replay preserves movement and issue event';
END $$;
DO $$ DECLARE result jsonb; n int; BEGIN
 INSERT INTO work_order_material_requirements(organization_id,work_order_id,canonical_asset_id,canonical_product_id,quantity_required) VALUES(fx(1),fx(103),fx(61),fx(42),4);
 result:=reserve_available_materials_to_work_order_v1(fx(1),fx(103)); ASSERT (result->>'units_reserved')::int=4;
 UPDATE maintenance_work_orders SET status='completed' WHERE id=fx(103);
 INSERT INTO fixture_frozen_receipts VALUES(fx(103),'{"snapshot":"frozen","reserved":4}');
 n:=release_work_order_material_reservations_v1(fx(1),fx(103),fx(42));ASSERT n=1;
 n:=release_work_order_material_reservations_v1(fx(1),fx(103),fx(42));ASSERT n=0;
 ASSERT (SELECT quantity_reserved=0 AND status='cancelled' FROM work_order_parts WHERE work_order_id=fx(103));
 PERFORM refresh_work_order_supply_need(fx(103));
 ASSERT (SELECT quantity_available=0 AND quantity_shortage=4 AND status='procurement_needed' FROM work_order_material_requirements WHERE work_order_id=fx(103));
 ASSERT (SELECT status='open' FROM work_order_supply_needs WHERE work_order_id=fx(103));
 ASSERT (SELECT count(*)=1 FROM work_order_parts WHERE work_order_id=fx(103));
 ASSERT (SELECT snapshot='{"snapshot":"frozen","reserved":4}'::jsonb FROM fixture_frozen_receipts WHERE work_order_id=fx(103));
 BEGIN PERFORM reserve_available_materials_to_work_order_v1(fx(1),fx(103)); RAISE EXCEPTION 'expected_terminal_reserve_fail'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%no admite nuevas reservas%'; END;
 BEGIN PERFORM issue_available_materials_to_work_order_v2(fx(1),fx(103)); RAISE EXCEPTION 'expected_terminal_bulk_fail'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%no admite nuevas entregas%'; END;
 BEGIN PERFORM issue_work_order_part(fx(103),fx(52),1,null); RAISE EXCEPTION 'expected_terminal_issue_fail'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM LIKE '%no admite nuevas entregas%'; END;
 RAISE WARNING 'PASS: terminal release + derived refresh, no new reservation or issue, frozen receipt unchanged';
END $$;
DO $$ DECLARE n numeric; BEGIN
 SELECT quantity_on_hand INTO n FROM warehouse_stock WHERE id=fx(52);
 PERFORM set_config('fixture.fail_event','part_issued',true);
 BEGIN PERFORM issue_work_order_part(fx(104),fx(52),2,null); RAISE EXCEPTION 'expected_rollback'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM='fixture_event_failure'; END;
 ASSERT (SELECT quantity_on_hand=n FROM warehouse_stock WHERE id=fx(52));
 ASSERT (SELECT count(*)=0 FROM stock_movements WHERE work_order_id=fx(104)); ASSERT (SELECT count(*)=0 FROM work_order_parts WHERE work_order_id=fx(104));
 PERFORM set_config('fixture.fail_event','',true);
 RAISE WARNING 'PASS: failed audit insertion rolls back issue and ledger/stock atomically';
END $$;
DO $$ DECLARE createp jsonb; approval jsonb; deliver jsonb; v jsonb; vid uuid; qr uuid; lid uuid; stock_before numeric; BEGIN
 SELECT quantity_on_hand INTO stock_before FROM warehouse_stock WHERE id=fx(51);
 createp:=jsonb_build_object('requestId',fx(301),'warehouseId',fx(31),'workOrderId',fx(105),'receiverId',fx(11),'reason','test voucher','lines',jsonb_build_array(jsonb_build_object('productId',fx(41),'quantity','2.5')));
 v:=warehouse_voucher_command_v1(fx(1),fx(11),'create',createp);vid:=(v->>'id')::uuid;qr:=(v->>'qr_reference')::uuid;
 ASSERT warehouse_voucher_command_v1(fx(1),fx(11),'create',createp)->>'id'=vid::text;
 ASSERT (SELECT count(*)=1 FROM warehouse_consumption_voucher_events WHERE voucher_id=vid AND action='create');
 approval:=jsonb_build_object('requestId',fx(302),'voucherId',vid,'reason','approved fixture');
 BEGIN PERFORM warehouse_voucher_command_v1(fx(1),fx(11),'approve',approval); RAISE EXCEPTION 'expected_role_fail'; EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM='not_authorized';END;
 v:=warehouse_voucher_command_v1(fx(1),fx(12),'approve',approval);ASSERT v->>'status'='approved';
 SELECT id INTO lid FROM warehouse_consumption_voucher_lines WHERE voucher_id=vid;
 deliver:=jsonb_build_object('requestId',fx(303),'voucherId',vid,'lineId',lid,'qrReference',qr,'receiverId',fx(11),'physicalConfirmed',true,'quantity','2.5');
 v:=warehouse_voucher_command_v1(fx(1),fx(12),'deliver',deliver);ASSERT v->>'status'='delivered';
 ASSERT (SELECT quantity_on_hand=stock_before-2.5 FROM warehouse_stock WHERE id=fx(51));
 ASSERT (SELECT quantity=2.5 AND performed_by=fx(22) FROM stock_movements WHERE reference_id=vid);
 UPDATE maintenance_work_orders SET status='closed' WHERE id=fx(105);
 ASSERT warehouse_voucher_command_v1(fx(1),fx(11),'create',createp)->>'id'=vid::text;
 ASSERT warehouse_voucher_command_v1(fx(1),fx(12),'approve',approval)->>'id'=vid::text;
 ASSERT warehouse_voucher_command_v1(fx(1),fx(12),'deliver',deliver)->>'id'=vid::text;
 ASSERT (SELECT count(*)=1 FROM stock_movements WHERE reference_id=vid);
 ASSERT (SELECT count(*)=3 FROM warehouse_consumption_voucher_events WHERE voucher_id=vid);
 BEGIN PERFORM warehouse_voucher_command_v1(fx(1),fx(12),'deliver',deliver||jsonb_build_object('quantity','1.0'));RAISE EXCEPTION 'expected_idempotency_conflict';EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM='idempotency_conflict';END;
 BEGIN PERFORM warehouse_voucher_command_v1(fx(1),fx(12),'deliver',deliver||jsonb_build_object('requestId',fx(304)));RAISE EXCEPTION 'expected_terminal_fail';EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM='invalid_work_order';END;
 BEGIN PERFORM warehouse_voucher_command_v1(fx(1),fx(11),'create',createp||jsonb_build_object('requestId',fx(305)));RAISE EXCEPTION 'expected_terminal_create_fail';EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM='invalid_work_order';END;
 RAISE WARNING 'PASS: voucher decimal aligned delivery, actor roles, replay after close, request conflict and terminal new action';
END $$;
DO $$ DECLARE v jsonb; p jsonb; vid uuid; qr uuid; lid uuid; stock_before numeric; BEGIN
 SELECT quantity_on_hand INTO stock_before FROM warehouse_stock WHERE id=fx(52);
 p:=jsonb_build_object('requestId',fx(311),'warehouseId',fx(31),'workOrderId',fx(106),'receiverId',fx(11),'reason','unreconciled fixture','lines',jsonb_build_array(jsonb_build_object('productId',fx(42),'quantity','1.25')));
 v:=warehouse_voucher_command_v1(fx(1),fx(11),'create',p);vid:=(v->>'id')::uuid;qr:=(v->>'qr_reference')::uuid;
 PERFORM warehouse_voucher_command_v1(fx(1),fx(12),'approve',jsonb_build_object('requestId',fx(312),'voucherId',vid,'reason','fixture approved'));
 SELECT id INTO lid FROM warehouse_consumption_voucher_lines WHERE voucher_id=vid;
 p:=jsonb_build_object('requestId',fx(313),'voucherId',vid,'lineId',lid,'qrReference',qr,'receiverId',fx(11),'physicalConfirmed',true,'quantity','1.25');
 BEGIN PERFORM warehouse_voucher_command_v1(fx(1),fx(12),'deliver',p); RAISE EXCEPTION 'expected_ack_fail';EXCEPTION WHEN OTHERS THEN ASSERT SQLERRM='stock_reconciliation_ack_required';END;
 ASSERT (SELECT delivered=0 FROM warehouse_consumption_voucher_lines WHERE id=lid);
 p:=p||jsonb_build_object('unreconciledStockConfirmed',true);
 v:=warehouse_voucher_command_v1(fx(1),fx(12),'deliver',p); ASSERT v->>'status'='delivered';
 PERFORM warehouse_voucher_command_v1(fx(1),fx(12),'deliver',p);
 ASSERT (SELECT count(*)=1 AND min(quantity)=1.25 FROM warehouse_voucher_stock_reconciliation_queue WHERE voucher_id=vid);
 ASSERT (SELECT count(*)=0 FROM stock_movements WHERE reference_id=vid);
 ASSERT (SELECT quantity_on_hand=stock_before FROM warehouse_stock WHERE id=fx(52));
 RAISE WARNING 'PASS: unreconciled voucher explicit ack queues once, no false stock or movement';
END $$;
DO $$ DECLARE v jsonb; vid uuid; BEGIN
 v:=warehouse_voucher_command_v1(fx(1),fx(11),'create',jsonb_build_object('requestId',fx(321),'warehouseId',fx(31),'workOrderId',fx(107),'receiverId',fx(11),'reason','cancel fixture','lines',jsonb_build_array(jsonb_build_object('productId',fx(41),'quantity','1'))));vid:=(v->>'id')::uuid;
 UPDATE maintenance_work_orders SET status='completed' WHERE id=fx(107);
 v:=warehouse_voucher_command_v1(fx(1),fx(11),'cancel',jsonb_build_object('requestId',fx(322),'voucherId',vid));ASSERT v->>'status'='cancelled';
 RAISE WARNING 'PASS: terminal voucher cancellation cleanup preserved';
END $$;
