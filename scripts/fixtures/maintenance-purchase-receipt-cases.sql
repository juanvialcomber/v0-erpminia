DO $test$
DECLARE o uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); w uuid:=gen_random_uuid(); w2 uuid:=gen_random_uuid(); pr uuid:=gen_random_uuid(); ot uuid:=gen_random_uuid(); rq uuid:=gen_random_uuid(); rl uuid:=gen_random_uuid(); qt uuid:=gen_random_uuid(); po uuid:=gen_random_uuid(); po2 uuid:=gen_random_uuid(); po3 uuid:=gen_random_uuid(); line_id bigint; line2 bigint; line3 bigint; key uuid:=gen_random_uuid(); rec uuid; v_lines jsonb; s uuid:=gen_random_uuid(); old_cost numeric; balance numeric; 
BEGIN
 INSERT INTO public.profiles(id,organization_id,role,status) VALUES(a,o,'admin','active');
 INSERT INTO auth.users VALUES(a);
 PERFORM set_config('mb09.actor',a::text,false);
 INSERT INTO public.warehouses(id,organization_id,code,status) VALUES(w,o,'002','active'),(w2,o,'003','active');
 INSERT INTO canonical.products(id,organization_id,product_code,name,unit,is_active,validation_status) VALUES(pr,o,'P-001','Fixture','L',true,'valid');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,status,timer_status) VALUES(ot,o,a,'completed','idle');
 INSERT INTO work_order_closure_cost_snapshots(work_order_id,organization_id,total_cost,closure_sequence) VALUES(ot,o,999,1);
 INSERT INTO canonical.procurement_requests(id,organization_id,request_number,work_order_id,status) VALUES(rq,o,'RQ',ot,'ordered');
 INSERT INTO canonical.procurement_request_lines(id,organization_id,request_id,canonical_product_id,quantity,unit) VALUES(rl,o,rq,pr,1,'L');
 INSERT INTO canonical.supplier_quotations(id,organization_id,request_id,quotation_number,status) VALUES(qt,o,rq,'QT','selected');
 INSERT INTO canonical.purchase_orders(id,organization_id,order_number,procurement_request_id,awarded_quotation_id,operational_status,status,currency) VALUES(po,o,'PO',rq,qt,'issued','ordered','CLP');
 INSERT INTO canonical.purchase_order_lines(organization_id,purchase_order_id,order_number,line_number,canonical_product_id,procurement_request_line_id,quantity,quantity_received,unit_cost,product_code,unit) VALUES(o,po,'PO',1,pr,rl,1,0,14,'P-001','L') RETURNING id INTO line_id;
 INSERT INTO public.warehouse_stock(id,organization_id,warehouse_id,part_code,canonical_product_id,quantity_on_hand,quantity_reserved,unit_cost,batch_number) VALUES(s,o,w,'P-001',pr,2,0,10,'LOT-A');
 v_lines:=jsonb_build_array(jsonb_build_object('purchase_order_line_id',line_id,'quantity_received','0.300001','quantity_accepted','0.200001','quantity_rejected','0.100000','batch_number','LOT-A'));
 rec:=public.motil_receive_purchase_order_preview_v2(o,po,v_lines,'002',key,a);
 IF rec IS NULL OR public.motil_receive_purchase_order_preview_v2(o,po,v_lines,'002',key,a) IS DISTINCT FROM rec THEN RAISE EXCEPTION 'fixture replay mismatch'; END IF;
 IF (SELECT count(*) FROM canonical.goods_receipts WHERE purchase_order_id=po)<>1 THEN RAISE EXCEPTION 'fixture duplicate'; END IF;
 SELECT quantity_on_hand,unit_cost INTO balance,old_cost FROM public.warehouse_stock WHERE id=s;
 IF balance<>2.200001 OR old_cost<>(2*10+0.200001*14)/(2+0.200001) THEN RAISE EXCEPTION 'fixture cost mismatch % %',balance,old_cost; END IF;
 IF (SELECT count(*) FROM public.bodega_motil_movement_book_v1 WHERE stock_id=s AND movement_kind='receipt' AND quantity_delta=0.200001)<>1 THEN RAISE EXCEPTION 'fixture central ledger missing'; END IF;
 IF (SELECT status FROM public.procurement_operational_orders WHERE id=po)<>'partially_received' THEN RAISE EXCEPTION 'projection partial wrong'; END IF;
 PERFORM public.motil_receive_purchase_order_preview_v2(o,po,jsonb_build_array(jsonb_build_object('purchase_order_line_id',line_id,'quantity_received','0.699999','batch_number','LOT-A')),'002',gen_random_uuid(),a);
 IF (SELECT status FROM public.procurement_operational_orders WHERE id=po)<>'received' THEN RAISE EXCEPTION 'projection final wrong'; END IF;
 IF (SELECT status FROM maintenance_work_orders WHERE id=ot)<>'completed' OR (SELECT total_cost FROM work_order_closure_cost_snapshots WHERE work_order_id=ot)<>999 THEN RAISE EXCEPTION 'closure altered'; END IF;
 INSERT INTO canonical.purchase_orders(id,organization_id,order_number,operational_status,status,currency) VALUES(po2,o,'PO2','issued','ordered','CLP');
 INSERT INTO canonical.purchase_order_lines(organization_id,purchase_order_id,order_number,line_number,canonical_product_id,quantity,quantity_received,unit_cost,product_code) VALUES(o,po2,'PO2',1,pr,1,0,14,'P-001') RETURNING id INTO line2;
 BEGIN
  PERFORM public.motil_receive_purchase_order_preview_v2(o,po2,jsonb_build_array(jsonb_build_object('purchase_order_line_id',line2,'quantity_received','1','batch_number','LOT-A')),'003',gen_random_uuid(),a);
  RAISE EXCEPTION 'legacy conflict not rejected';
 EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'RECEIPT_LEGACY_BATCH_CONFLICT' THEN RAISE; END IF; END;
 IF EXISTS(SELECT 1 FROM canonical.goods_receipts WHERE purchase_order_id=po2) THEN RAISE EXCEPTION 'rollback broken'; END IF;
 PERFORM public.motil_receive_purchase_order_preview_v2(o,po2,jsonb_build_array(jsonb_build_object('purchase_order_line_id',line2,'quantity_received','0.000001','batch_number','OTHER')),'003',gen_random_uuid(),a);
 IF (SELECT quantity_on_hand FROM public.warehouse_stock WHERE organization_id=o AND warehouse_id=w2 AND batch_number='OTHER')<>0.000001 THEN RAISE EXCEPTION 'decimal or no OT mismatch'; END IF;
 INSERT INTO canonical.purchase_orders(id,organization_id,order_number,operational_status,status,currency) VALUES(po3,o,'PO3','issued','ordered','CLP');
 INSERT INTO canonical.purchase_order_lines(organization_id,purchase_order_id,order_number,line_number,canonical_product_id,procurement_request_line_id,quantity,quantity_received,unit_cost,product_code) VALUES(o,po3,'PO3',1,pr,rl,1,0,14,'P-001') RETURNING id INTO line3;
 PERFORM public.motil_receive_purchase_order_preview_v2(o,po3,jsonb_build_array(jsonb_build_object('purchase_order_line_id',line3,'quantity_received','1','batch_number','LINEONLY')),'003',gen_random_uuid(),a);
 RAISE NOTICE 'MB12_SEQUENTIAL_OK';
END;$test$;

