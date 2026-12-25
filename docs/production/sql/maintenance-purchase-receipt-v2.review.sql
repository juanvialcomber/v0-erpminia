-- MB-12 REVIEW ONLY: run in disposable local PostgreSQL. Not a migration.
-- Parent OT locks precede PO/request/line/stock locks; receipt is independent of
-- technical completion. Does not install materially or backfill historic costs.
BEGIN;
CREATE TABLE public.motil_purchase_receipt_requests_v2 (
 organization_id uuid NOT NULL,request_id uuid NOT NULL,purchase_order_id uuid NOT NULL,
 actor_profile_id uuid NOT NULL,payload jsonb NOT NULL,receipt_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,request_id),UNIQUE(receipt_id)
);
ALTER TABLE public.motil_purchase_receipt_requests_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.motil_purchase_receipt_requests_v2 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.motil_purchase_receipt_graph_v2(p_org uuid,p_po uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,canonical,pg_temp AS $graph$
 WITH p AS (SELECT * FROM canonical.purchase_orders WHERE id=p_po AND organization_id=p_org),
 lines AS (
  SELECT l.id,l.organization_id,l.procurement_request_line_id,rl.id linked_line_id,rl.organization_id linked_line_org,
    rl.request_id,r.id linked_request_id,r.organization_id linked_request_org,r.work_order_id,r.canonical_asset_id
  FROM canonical.purchase_order_lines l
  LEFT JOIN canonical.procurement_request_lines rl ON rl.id=l.procurement_request_line_id
  LEFT JOIN canonical.procurement_requests r ON r.id=rl.request_id
  WHERE l.purchase_order_id=p_po
 ),
 header AS (
  SELECT p.id,p.procurement_request_id,p.awarded_quotation_id,r.id found_request_id,r.organization_id request_org,r.work_order_id,r.canonical_asset_id
  FROM p LEFT JOIN canonical.procurement_requests r ON r.id=p.procurement_request_id
 ),
 operational AS (SELECT id,organization_id,work_order_id,canonical_asset_id,intake_request_id FROM public.procurement_operational_orders WHERE id=p_po)
 SELECT jsonb_build_object(
  'header',(SELECT to_jsonb(h) FROM header h),
  'lines',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM lines l),'[]'::jsonb),
  'operational',(SELECT to_jsonb(o) FROM operational o),
  'parents',coalesce((SELECT jsonb_agg(q.work_order_id ORDER BY q.work_order_id) FROM
    (SELECT work_order_id FROM header WHERE work_order_id IS NOT NULL UNION SELECT work_order_id FROM lines WHERE work_order_id IS NOT NULL) q),'[]'::jsonb),
  'valid',EXISTS(SELECT 1 FROM header h WHERE
    (h.procurement_request_id IS NULL OR (h.found_request_id=h.procurement_request_id AND h.request_org=p_org))
    AND NOT EXISTS(SELECT 1 FROM lines l WHERE l.organization_id IS DISTINCT FROM p_org OR
      (l.procurement_request_line_id IS NOT NULL AND
        (l.linked_line_id IS NULL OR l.linked_line_org IS DISTINCT FROM p_org OR l.linked_request_id IS NULL OR
         l.linked_request_org IS DISTINCT FROM p_org OR
         (h.procurement_request_id IS NOT NULL AND l.request_id IS DISTINCT FROM h.procurement_request_id))))
    AND NOT EXISTS(SELECT 1 FROM operational o WHERE o.organization_id IS DISTINCT FROM p_org OR
        o.work_order_id IS DISTINCT FROM h.work_order_id OR o.intake_request_id IS DISTINCT FROM h.procurement_request_id OR o.canonical_asset_id IS DISTINCT FROM h.canonical_asset_id))
 ) FROM p
$graph$;

-- Keep existing canonical movement type; Central's real ledger must recognize it.
CREATE OR REPLACE FUNCTION public.capture_bodega_motil_stock_movement_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'canonical', 'auth'
AS $function$
declare
  v_stock public.warehouse_stock%rowtype;
  v_product canonical.products%rowtype;
  v_warehouse_code text;
  v_kind text;
  v_delta numeric(20,6);
  v_profile_id uuid;
begin
  select * into v_stock from public.warehouse_stock where id=new.stock_id and organization_id=new.organization_id;
  if not found or v_stock.warehouse_id is null then return new; end if;
  select code into v_warehouse_code from public.warehouses
    where id=v_stock.warehouse_id and organization_id=new.organization_id;
  if v_warehouse_code is distinct from '002' then return new; end if;
  if v_stock.quantity_on_hand is null then raise exception 'Saldo Central no verificado; movimiento rechazado'; end if;
  if new.canonical_product_id is null or new.canonical_product_id is distinct from v_stock.canonical_product_id then
    raise exception 'Movimiento MOTIL sin identidad de producto canónica para Bodega Central';
  end if;
  select * into v_product from canonical.products
    where id=new.canonical_product_id and organization_id=new.organization_id
      and is_active is true and validation_status='valid' and nullif(btrim(unit),'') is not null;
  if not found then raise exception 'Producto MOTIL no validado para el libro de movimientos'; end if;

  case lower(btrim(new.movement_type))
    when 'opening' then v_kind:='opening'; v_delta:=new.quantity;
    when 'receipt' then v_kind:='receipt'; v_delta:=new.quantity;
    when 'in' then v_kind:='receipt'; v_delta:=new.quantity;
    when 'purchase' then v_kind:='receipt'; v_delta:=new.quantity;
    when 'purchase_receipt' then v_kind:='receipt'; v_delta:=new.quantity;
    when 'issue' then v_kind:='delivery'; v_delta:=-new.quantity;
    when 'out' then v_kind:='delivery'; v_delta:=-new.quantity;
    when 'consumption' then v_kind:='delivery'; v_delta:=-new.quantity;
    when 'adjustment_in' then v_kind:='adjustment'; v_delta:=new.quantity;
    when 'adjustment_out' then v_kind:='adjustment'; v_delta:=-new.quantity;
    else raise exception 'unsupported_movement_type_for_central';
  end case;
  if new.performed_by is not null then
    select profile_id into v_profile_id from public.auth_profile_identity_links
      where auth_user_id=new.performed_by order by created_at desc limit 1;
    if v_profile_id is null and exists(select 1 from public.profiles where id=new.performed_by and organization_id=new.organization_id) then
      v_profile_id:=new.performed_by;
    end if;
  end if;
  insert into public.bodega_motil_movement_book_v1 (
    organization_id,warehouse_id,stock_id,canonical_product_id,product_code,product_name,unit_of_measure,
    movement_kind,posting_state,physical_quantity,quantity_delta,balance_after,count_id,stock_movement_id,reference_doc,reference_id,reason,
    actor_profile_id,actor_auth_user_id,request_id,request_payload,created_at
  ) values (
    new.organization_id,v_stock.warehouse_id,v_stock.id,v_product.id,v_product.product_code,v_product.name,v_product.unit,
    v_kind,'posted',abs(new.quantity),v_delta,v_stock.quantity_on_hand,
    case when (lower(btrim(new.movement_type))='opening' and new.reference_doc='motil_opening_count')
           or (lower(btrim(new.movement_type)) in ('adjustment_in','adjustment_out') and new.reference_doc='motil_count_adjustment')
         then new.reference_id else null end,
    new.id,new.reference_doc,new.reference_id,new.reason,v_profile_id,new.performed_by,new.request_id,new.request_payload,new.created_at
  ) on conflict do nothing;
  return new;
end;
$function$;

-- The live CASE expression references NEW.receipt_id on purchase_order_lines
-- (and vice versa); composite-record field resolution fails before CASE can
-- short-circuit. Preserve trigger signature and split into procedural branches.
CREATE OR REPLACE FUNCTION public.sync_canonical_procurement_order_trigger_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'canonical', 'pg_temp'
AS $trigger$
DECLARE v_po_id uuid;
BEGIN
 IF tg_table_name='goods_receipt_lines' THEN
  SELECT gr.purchase_order_id INTO v_po_id FROM canonical.goods_receipts gr WHERE gr.id=NEW.receipt_id;
 ELSIF tg_table_name='purchase_order_lines' THEN
  v_po_id:=NEW.purchase_order_id;
 ELSE
  RAISE EXCEPTION 'Unsupported procurement projection source';
 END IF;
 PERFORM public.sync_canonical_procurement_order_to_operational_v1(v_po_id);
 RETURN NEW;
END;
$trigger$;

CREATE OR REPLACE FUNCTION public.motil_receive_purchase_order_preview_v2(
 p_organization_id uuid,p_purchase_order_id uuid,p_lines jsonb,p_warehouse_code text,
 p_request_id uuid,p_received_by uuid,p_received_by_name text DEFAULT NULL,p_notes text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,canonical,auth,pg_temp AS $fn$
DECLARE
 po canonical.purchase_orders%ROWTYPE; pol canonical.purchase_order_lines%ROWTYPE; product canonical.products%ROWTYPE;
 stock public.warehouse_stock%ROWTYPE; wh public.warehouses%ROWTYPE; actor public.profiles%ROWTYPE;
 replay public.motil_purchase_receipt_requests_v2%ROWTYPE;
 graph jsonb; current_graph jsonb; payload jsonb; parent_id uuid; n int; key_row record;
 rec_id uuid:=gen_random_uuid(); rec_no text; item jsonb; qty numeric; accepted numeric; rejected numeric;
 stock_id uuid; expiry date; batch text; total_remaining numeric; auth_actor_id uuid; auth_ids uuid[];
 v_now timestamptz; v_line_id bigint;
BEGIN
 IF p_organization_id IS NULL OR p_purchase_order_id IS NULL OR p_request_id IS NULL OR p_received_by IS NULL
  OR p_warehouse_code IS NULL OR btrim(p_warehouse_code)='' OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array'
  OR jsonb_array_length(p_lines)=0 THEN RAISE EXCEPTION 'RECEIPT_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 IF public.current_application_user_id() IS DISTINCT FROM p_received_by THEN RAISE EXCEPTION 'RECEIPT_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO actor FROM public.profiles WHERE id=p_received_by AND organization_id=p_organization_id
   AND lower(coalesce(status,''))='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF lower(coalesce(actor.role,'')) NOT IN ('admin','superadmin','super_admin') AND NOT EXISTS(
   SELECT 1 FROM public.role_matrix rm WHERE rm.cargo_id=actor.cargo_id AND rm.module_key IN ('bodega_inventario','fin_compras') AND rm.access_level='ED'
 ) THEN RAISE EXCEPTION 'RECEIPT_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 -- Per-request idempotency lock touches no operational rows; different requests
 -- lock OTs first below. Same request with different payload never replays.
 PERFORM pg_advisory_xact_lock(hashtextextended('motil:receipt:'||p_organization_id::text||':'||p_request_id::text,0));
 payload:=jsonb_build_object('lines',p_lines,'warehouse_code',btrim(p_warehouse_code),'notes',p_notes);
 SELECT * INTO replay FROM public.motil_purchase_receipt_requests_v2 WHERE organization_id=p_organization_id AND request_id=p_request_id;
 IF FOUND THEN
   IF replay.purchase_order_id IS DISTINCT FROM p_purchase_order_id OR replay.actor_profile_id IS DISTINCT FROM p_received_by
    OR replay.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'RECEIPT_REQUEST_CONFLICT' USING ERRCODE='55000'; END IF;
   RETURN replay.receipt_id;
 END IF;

 graph:=public.motil_purchase_receipt_graph_v2(p_organization_id,p_purchase_order_id);
 IF graph IS NULL OR graph->'valid' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'RECEIPT_LINKAGE_INVALID' USING ERRCODE='42501'; END IF;
 FOR parent_id IN SELECT value::uuid FROM jsonb_array_elements_text(graph->'parents') ORDER BY value LOOP
   PERFORM 1 FROM public.maintenance_work_orders WHERE organization_id=p_organization_id AND id=parent_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_LINKAGE_INVALID' USING ERRCODE='42501'; END IF;
 END LOOP;
 -- No OT status gate here: valid receipts after technical close remain valid.
 SELECT * INTO po FROM canonical.purchase_orders WHERE id=p_purchase_order_id AND organization_id=p_organization_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_LINKAGE_INVALID' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM canonical.purchase_order_lines WHERE purchase_order_id=po.id ORDER BY id FOR UPDATE;
 PERFORM 1 FROM canonical.procurement_request_lines WHERE id IN(
  SELECT (x->>'procurement_request_line_id')::uuid FROM jsonb_array_elements(graph->'lines') AS x WHERE x->>'procurement_request_line_id' IS NOT NULL
 ) ORDER BY id FOR SHARE;
 PERFORM 1 FROM canonical.procurement_requests WHERE id IN(
  SELECT (graph->'header'->>'procurement_request_id')::uuid UNION
  SELECT (x->>'request_id')::uuid FROM jsonb_array_elements(graph->'lines') AS x WHERE x->>'request_id' IS NOT NULL
 ) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.procurement_operational_orders WHERE id=po.id FOR UPDATE;
 current_graph:=public.motil_purchase_receipt_graph_v2(p_organization_id,po.id);
 IF current_graph IS DISTINCT FROM graph THEN RAISE EXCEPTION 'RECEIPT_LINKAGE_CHANGED' USING ERRCODE='55000'; END IF;
 IF lower(coalesce(po.operational_status,po.status,'')) IN ('cancelled','canceled','closed','received') THEN
  RAISE EXCEPTION 'RECEIPT_ORDER_NOT_OPEN' USING ERRCODE='55000';
 END IF;
 SELECT * INTO actor FROM public.profiles WHERE id=p_received_by AND organization_id=p_organization_id
   AND lower(coalesce(status,''))='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 IF lower(coalesce(actor.role,'')) NOT IN ('admin','superadmin','super_admin') THEN
  PERFORM 1 FROM public.role_matrix rm WHERE rm.cargo_id=actor.cargo_id AND rm.module_key IN ('bodega_inventario','fin_compras') AND rm.access_level='ED' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_ACTOR_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO wh FROM public.warehouses WHERE organization_id=p_organization_id AND code=btrim(p_warehouse_code) AND status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_WAREHOUSE_INVALID' USING ERRCODE='55000'; END IF;
 SELECT array_agg(q.auth_user_id) INTO auth_ids FROM(
  SELECT DISTINCT l.auth_user_id FROM public.auth_profile_identity_links l WHERE l.profile_id=p_received_by
 )q;
 IF coalesce(cardinality(auth_ids),0)>1 THEN RAISE EXCEPTION 'RECEIPT_ACTOR_IDENTITY_AMBIGUOUS' USING ERRCODE='42501'; END IF;
 auth_actor_id:=auth_ids[1];
 IF auth_actor_id IS NULL AND EXISTS(SELECT 1 FROM auth.users WHERE id=p_received_by) THEN auth_actor_id:=p_received_by; END IF;

 -- Validate every line before touching physical stock. Canonical quantities are
 -- numeric, no floats. Multiple rows on the same PO line may split batches.
 FOR item IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR coalesce(item->>'purchase_order_line_id','') !~ '^[0-9]+$'
    OR coalesce(item->>'quantity_received','') !~ '^[0-9]+(\.[0-9]{1,6})?$'
    OR (item ? 'quantity_accepted' AND coalesce(item->>'quantity_accepted','') !~ '^[0-9]+(\.[0-9]{1,6})?$')
    OR (item ? 'quantity_rejected' AND coalesce(item->>'quantity_rejected','') !~ '^[0-9]+(\.[0-9]{1,6})?$')
    THEN RAISE EXCEPTION 'RECEIPT_INPUT_INVALID' USING ERRCODE='22023'; END IF;
  v_line_id:=(item->>'purchase_order_line_id')::bigint;
  SELECT * INTO pol FROM canonical.purchase_order_lines WHERE id=v_line_id AND purchase_order_id=po.id AND organization_id=p_organization_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_LINE_INVALID' USING ERRCODE='22023'; END IF;
  qty:=(item->>'quantity_received')::numeric;
  accepted:=coalesce((item->>'quantity_accepted')::numeric,qty); rejected:=coalesce((item->>'quantity_rejected')::numeric,qty-accepted);
  IF qty<=0 OR qty>=100000000000000 OR accepted<0 OR rejected<0 OR accepted+rejected<>qty OR
    round(qty,6)<>qty OR round(accepted,6)<>accepted OR round(rejected,6)<>rejected
  THEN RAISE EXCEPTION 'RECEIPT_QUANTITY_INVALID' USING ERRCODE='22023'; END IF;
  IF pol.quantity IS NULL OR pol.quantity<=0 OR pol.quantity::text IN ('NaN','Infinity','-Infinity') OR
    coalesce(pol.quantity_received,0)<0 OR coalesce(pol.quantity_received,0)::text IN ('NaN','Infinity','-Infinity')
    THEN RAISE EXCEPTION 'RECEIPT_QUANTITY_INVALID' USING ERRCODE='55000'; END IF;
  IF accepted>0 AND pol.canonical_product_id IS NOT NULL THEN
   SELECT * INTO product FROM canonical.products WHERE id=pol.canonical_product_id AND organization_id=p_organization_id FOR SHARE;
   IF NOT FOUND OR nullif(btrim(product.product_code),'') IS NULL THEN RAISE EXCEPTION 'RECEIPT_PRODUCT_INVALID' USING ERRCODE='55000'; END IF;
   IF pol.unit_cost IS NULL OR pol.unit_cost<0 OR pol.unit_cost::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'RECEIPT_COST_UNVERIFIED' USING ERRCODE='55000'; END IF;
   IF auth_actor_id IS NULL THEN RAISE EXCEPTION 'RECEIPT_ACTOR_IDENTITY_AMBIGUOUS' USING ERRCODE='42501'; END IF;
  END IF;
  IF item->>'expiry_date' IS NOT NULL AND item->>'expiry_date'<>'' THEN PERFORM (item->>'expiry_date')::date; END IF;
 END LOOP;
 -- Serializes absent-stock inserts too. Product/batch keys ordered globally (the
 -- legacy uniqueness constraint spans warehouses). Physical rows never reparent.
 FOR key_row IN SELECT DISTINCT c.product_code,coalesce(nullif(btrim(x->>'batch_number'),''),'') batch_key
   FROM jsonb_array_elements(p_lines) x JOIN canonical.purchase_order_lines l ON l.id=(x->>'purchase_order_line_id')::bigint
   JOIN canonical.products c ON c.id=l.canonical_product_id
   WHERE l.purchase_order_id=po.id AND l.organization_id=p_organization_id
   AND coalesce((x->>'quantity_accepted')::numeric,(x->>'quantity_received')::numeric)>0
   ORDER BY c.product_code,batch_key
 LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended('motil:receipt-stock:'||jsonb_build_array(p_organization_id,key_row.product_code,key_row.batch_key)::text,0));
   PERFORM 1 FROM public.warehouse_stock WHERE organization_id=p_organization_id AND warehouse_id=wh.id
     AND part_code=key_row.product_code AND coalesce(batch_number,'')=key_row.batch_key ORDER BY id FOR UPDATE;
 END LOOP;
 v_now:=clock_timestamp(); rec_no:='GR-'||to_char(v_now,'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
 INSERT INTO canonical.goods_receipts(id,organization_id,receipt_number,purchase_order_id,received_at,received_by,received_by_name,warehouse_code,status,notes)
 VALUES(rec_id,p_organization_id,rec_no,po.id,v_now,p_received_by,p_received_by_name,wh.code,'received',p_notes);
 FOR item IN SELECT value FROM jsonb_array_elements(p_lines) ORDER BY (value->>'purchase_order_line_id')::bigint,coalesce(value->>'batch_number','') LOOP
  SELECT * INTO pol FROM canonical.purchase_order_lines WHERE id=(item->>'purchase_order_line_id')::bigint AND purchase_order_id=po.id AND organization_id=p_organization_id FOR UPDATE;
  qty:=(item->>'quantity_received')::numeric; accepted:=coalesce((item->>'quantity_accepted')::numeric,qty); rejected:=coalesce((item->>'quantity_rejected')::numeric,qty-accepted);
  IF coalesce(pol.quantity_received,0)+qty>pol.quantity THEN RAISE EXCEPTION 'RECEIPT_EXCEEDS_ORDERED' USING ERRCODE='55000'; END IF;
  batch:=nullif(btrim(item->>'batch_number'),''); expiry:=nullif(item->>'expiry_date','')::date;
  INSERT INTO canonical.goods_receipt_lines(organization_id,receipt_id,purchase_order_line_id,canonical_product_id,quantity_received,quantity_accepted,quantity_rejected,batch_number,expiry_date,notes)
  VALUES(p_organization_id,rec_id,pol.id,pol.canonical_product_id,qty,accepted,rejected,batch,expiry,item->>'notes');
  UPDATE canonical.purchase_order_lines SET quantity_received=coalesce(quantity_received,0)+qty WHERE id=pol.id AND organization_id=p_organization_id;
  IF accepted>0 AND pol.canonical_product_id IS NOT NULL THEN
   SELECT * INTO product FROM canonical.products WHERE id=pol.canonical_product_id AND organization_id=p_organization_id;
   SELECT count(*) INTO n FROM public.warehouse_stock WHERE organization_id=p_organization_id AND warehouse_id=wh.id
     AND part_code=product.product_code AND coalesce(batch_number,'')=coalesce(batch,'');
   IF n>1 THEN RAISE EXCEPTION 'RECEIPT_STOCK_IDENTITY_AMBIGUOUS' USING ERRCODE='55000'; END IF;
   SELECT * INTO stock FROM public.warehouse_stock WHERE organization_id=p_organization_id AND warehouse_id=wh.id
     AND part_code=product.product_code AND coalesce(batch_number,'')=coalesce(batch,'') FOR UPDATE;
   IF NOT FOUND THEN
    -- The older live UNIQUE(org,part,batch) forbids non-null same batch in
    -- different warehouses. Fail explicitly instead of overwriting another row.
    IF batch IS NOT NULL AND EXISTS(SELECT 1 FROM public.warehouse_stock WHERE organization_id=p_organization_id AND part_code=product.product_code AND batch_number=batch) THEN
      RAISE EXCEPTION 'RECEIPT_LEGACY_BATCH_CONFLICT' USING ERRCODE='55000'; END IF;
    INSERT INTO public.warehouse_stock(organization_id,warehouse_id,part_code,part_name,quantity_on_hand,quantity_reserved,unit_cost,batch_number,expiry_date,canonical_product_id)
    VALUES(p_organization_id,wh.id,product.product_code,product.name,accepted,0,pol.unit_cost,batch,expiry,pol.canonical_product_id)
    RETURNING id INTO stock_id;
   ELSE
    IF stock.canonical_product_id IS DISTINCT FROM pol.canonical_product_id OR stock.expiry_date IS DISTINCT FROM expiry
      THEN RAISE EXCEPTION 'RECEIPT_STOCK_IDENTITY_AMBIGUOUS' USING ERRCODE='55000'; END IF;
    IF stock.quantity_on_hand IS NULL OR stock.quantity_on_hand<0 OR stock.quantity_on_hand+accepted>=100000000000000
      OR stock.quantity_on_hand::text IN ('NaN','Infinity','-Infinity') OR
      (stock.quantity_on_hand>0 AND (stock.unit_cost IS NULL OR stock.unit_cost<0 OR stock.unit_cost::text IN ('NaN','Infinity','-Infinity')))
      THEN RAISE EXCEPTION 'RECEIPT_COST_UNVERIFIED' USING ERRCODE='55000'; END IF;
    UPDATE public.warehouse_stock SET quantity_on_hand=quantity_on_hand+accepted,
      unit_cost=CASE WHEN quantity_on_hand=0 THEN pol.unit_cost ELSE ((quantity_on_hand*unit_cost)+(accepted*pol.unit_cost))/(quantity_on_hand+accepted) END,
      updated_at=v_now WHERE id=stock.id AND organization_id=p_organization_id;
    stock_id:=stock.id;
   END IF;
   INSERT INTO public.stock_movements(organization_id,stock_id,movement_type,quantity,reference_doc,reference_id,performed_by,reason,notes,work_order_id,canonical_asset_id,canonical_product_id,unit_cost,total_cost,request_payload)
   VALUES(p_organization_id,stock_id,'purchase_receipt',accepted,po.order_number,po.id,auth_actor_id,'Recepción de orden de compra',p_notes,NULL,NULL,pol.canonical_product_id,pol.unit_cost,accepted*pol.unit_cost,
      jsonb_build_object('receipt_id',rec_id,'receipt_request_id',p_request_id,'purchase_order_line_id',pol.id,'warehouse_code',wh.code));
  END IF; -- Non-canonical service/labor lines can be received, never invent stock.
 END LOOP;
 SELECT sum(greatest(coalesce(quantity,0)-coalesce(quantity_received,0),0)) INTO total_remaining FROM canonical.purchase_order_lines WHERE purchase_order_id=po.id AND organization_id=p_organization_id;
 UPDATE canonical.purchase_orders SET operational_status=CASE WHEN total_remaining=0 THEN 'received' ELSE 'partially_received' END,
 status=CASE WHEN total_remaining=0 THEN 'received' ELSE 'partial' END,updated_at=v_now WHERE id=po.id AND organization_id=p_organization_id;
 IF po.procurement_request_id IS NOT NULL AND total_remaining=0 THEN
  UPDATE canonical.procurement_requests SET status='received',updated_at=v_now WHERE id=po.procurement_request_id AND organization_id=p_organization_id;
 END IF;
 -- Existing AFTER row triggers sync while header is still at old status; final sync
 -- must see committed receipt quantities and final PO status in this transaction.
 PERFORM public.sync_canonical_procurement_order_to_operational_v1(po.id);
 INSERT INTO canonical.procurement_events(organization_id,request_id,quotation_id,purchase_order_id,receipt_id,event_type,summary,payload,actor_id)
 VALUES(p_organization_id,po.procurement_request_id,po.awarded_quotation_id,po.id,rec_id,'goods_received','Recepción registrada contra OC',
 jsonb_build_object('receipt_number',rec_no,'remaining_quantity',total_remaining,'request_id',p_request_id,'warehouse_code',wh.code),p_received_by);
 INSERT INTO public.motil_purchase_receipt_requests_v2(organization_id,request_id,purchase_order_id,actor_profile_id,payload,receipt_id)
 VALUES(p_organization_id,p_request_id,po.id,p_received_by,payload,rec_id);
 RETURN rec_id;
END;$fn$;
CREATE OR REPLACE FUNCTION public.motil_purchase_receipt_preview_ready_v2() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$SELECT true$$;
REVOKE ALL ON FUNCTION public.motil_purchase_receipt_graph_v2(uuid,uuid),public.motil_receive_purchase_order_preview_v2(uuid,uuid,jsonb,text,uuid,uuid,text,text),public.motil_purchase_receipt_preview_ready_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_receive_purchase_order_preview_v2(uuid,uuid,jsonb,text,uuid,uuid,text,text),public.motil_purchase_receipt_preview_ready_v2() TO service_role;
COMMIT;
