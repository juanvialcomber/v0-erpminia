DO $cases$
DECLARE org uuid:=gen_random_uuid(); other_org uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid(); tech uuid:=gen_random_uuid(); tech_person uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); other_person uuid:=gen_random_uuid();
 ot uuid:=gen_random_uuid(); active_ot uuid:=gen_random_uuid(); cancel_ot uuid:=gen_random_uuid(); historical_ot uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid();
 cc uuid:=gen_random_uuid(); rq uuid:=gen_random_uuid(); rql uuid:=gen_random_uuid(); po uuid:=gen_random_uuid(); gr uuid:=gen_random_uuid(); grl uuid:=gen_random_uuid(); start_stamp timestamp; old_version jsonb; result jsonb; event_count int;
BEGIN
 INSERT INTO public.profiles(id,organization_id,role,status) VALUES(admin_id,org,'admin','active'),(tech,org,'tecnico','active'),(outsider,other_org,'admin','active');
 INSERT INTO public.people(id,organization_id,profile_id,employment_status,full_name) VALUES(tech_person,org,tech,'active','Assigned'),(other_person,other_org,outsider,'active','Other');
 INSERT INTO public.cost_centers VALUES(cc,org,'active');
 INSERT INTO public.maintenance_work_orders(id,organization_id,created_by,title,status,work_type,scheduled_date,canonical_asset_id,timer_status,support_people,actual_duration_hours,total_timer_seconds,total_timer_minutes)
 VALUES(ot,org,admin_id,'Original','open','preventive',current_date,asset,'idle','[]',0,0,0),
 (active_ot,org,admin_id,'Active','in_progress','corrective',current_date,asset,'idle','[]',2,7200,120),
 (cancel_ot,org,admin_id,'Cancel','open','preventive',current_date,asset,'idle','[]',0,0,0),
 (historical_ot,org,NULL,'Historical','open','preventive',current_date,asset,'idle','[]',0,0,0);
 UPDATE public.maintenance_work_orders SET assigned_person_id=tech_person WHERE id IN (active_ot,cancel_ot);
 PERFORM set_config('mb09.actor',admin_id::text,false);
 old_version:=public.fixture_lifecycle_expected(ot);
 result:=public.motil_patch_work_order_preview_v2(org,ot,old_version,jsonb_build_object('title','Revised','assigned_person_id',tech_person,'assigned_to_name','Untrusted Name','cost_center_id',cc,'meter_reading',100,'meter_unit','hours'));
 IF result->>'assigned_to_name'<>'Assigned' OR result->>'title'<>'Revised' OR (result->>'meter_reading')::numeric<>100 THEN RAISE EXCEPTION 'fixture legitimate planning failed'; END IF;
 IF (SELECT count(*) FROM work_order_events WHERE work_order_id=ot AND event_type='work_order_updated' AND actor_id=admin_id)<>1 THEN RAISE EXCEPTION 'fixture audit missing'; END IF;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,ot,old_version,'{"title":"Stale"}'); RAISE EXCEPTION 'stale edit accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LIFECYCLE_ORDER_CHANGED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"status":"open"}'); RAISE EXCEPTION 'backwards edit accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LIFECYCLE_BACKWARD_TRANSITION' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"priority":"low"}'); RAISE EXCEPTION 'rewrote planning'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LIFECYCLE_PLANNING_FROZEN' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"status":"completed"}'); RAISE EXCEPTION 'completed bypass accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ATOMIC_RPC_REQUIRED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"actual_duration_hours":1}'); RAISE EXCEPTION 'duration reduced'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LIFECYCLE_DURATION_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,historical_ot,public.fixture_lifecycle_expected(historical_ot),'{"title":"Illegal"}'); RAISE EXCEPTION 'historical mutable'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ORDER_SCOPE_DENIED' THEN RAISE; END IF; END;
 PERFORM set_config('mb09.actor',tech::text,false);
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"title":"Illegal"}'); RAISE EXCEPTION 'technician structural edit accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ACTOR_DENIED' THEN RAISE; END IF; END;
 result:=public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"root_cause":"Real cause","preventive_actions":"Real action","actual_duration_hours":2,"meter_reading":100,"meter_exit_reading":101,"meter_unit":"hours"}');
 IF result->>'root_cause'<>'Real cause' OR (result->>'meter_exit_reading')::numeric<>101 THEN RAISE EXCEPTION 'execution evidence not preserved'; END IF;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"meter_exit_reading":99}'); RAISE EXCEPTION 'meter backwards accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN IF SQLERRM<>'LIFECYCLE_METER_INVALID' THEN RAISE; END IF; END;
 PERFORM set_config('mb09.actor',outsider::text,false);
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,active_ot,public.fixture_lifecycle_expected(active_ot),'{"root_cause":"Outside"}'); RAISE EXCEPTION 'cross tenant accepted'; EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_ACTOR_DENIED' THEN RAISE; END IF; END;
 PERFORM set_config('mb09.actor',admin_id::text,false);
 INSERT INTO public.procurement_operational_orders VALUES(gen_random_uuid(),org,cancel_ot,'issued');
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,cancel_ot,public.fixture_lifecycle_expected(cancel_ot),'{"status":"cancelled"}'); RAISE EXCEPTION 'cancel with open supply accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LIFECYCLE_SUPPLY_OPEN' THEN RAISE; END IF; END;
 UPDATE public.procurement_operational_orders SET status='received' WHERE work_order_id=cancel_ot;
 -- Direct canonical line-only purchase receipt may not be in projection.
 INSERT INTO canonical.procurement_requests VALUES(rq,org,cancel_ot);
 INSERT INTO canonical.procurement_request_lines VALUES(rql,org,rq);
 INSERT INTO canonical.purchase_orders VALUES(po,org,NULL);
 INSERT INTO canonical.purchase_order_lines VALUES(913001,org,po,rql);
 INSERT INTO canonical.goods_receipts VALUES(gr,org,po);
 INSERT INTO canonical.goods_receipt_lines VALUES(grl,org,gr,913001,1);
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,cancel_ot,public.fixture_lifecycle_expected(cancel_ot),'{"status":"cancelled"}'); RAISE EXCEPTION 'cancel with physical receipt accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LIFECYCLE_SUPPLY_OPEN' THEN RAISE; END IF; END;
 -- Synthetic rejected-only receipt has no accepted physical stock.
 UPDATE canonical.goods_receipt_lines SET quantity_accepted=0 WHERE id=grl;

 UPDATE public.maintenance_work_orders SET timer_status='paused' WHERE id=cancel_ot;
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,cancel_ot,public.fixture_lifecycle_expected(cancel_ot),'{"status":"cancelled"}'); RAISE EXCEPTION 'cancel with paused timer accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'LIFECYCLE_TIMER_ACTIVE' THEN RAISE; END IF; END;
 UPDATE public.maintenance_work_orders SET timer_status='idle' WHERE id=cancel_ot;
 result:=public.motil_patch_work_order_preview_v2(org,cancel_ot,public.fixture_lifecycle_expected(cancel_ot),'{"status":"cancelled"}');
 IF result->>'status'<>'cancelled' OR (SELECT count(*) FROM work_order_events WHERE work_order_id=cancel_ot AND event_type='work_order_cancelled')<>1 THEN RAISE EXCEPTION 'safe cancellation failed'; END IF;
 -- Terminal state cannot be reopened, even with an exact fresh version.
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,cancel_ot,public.fixture_lifecycle_expected(cancel_ot),'{"status":"open"}'); RAISE EXCEPTION 'terminal reopened'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
 IF has_function_privilege('authenticated','public.motil_patch_work_order_preview_v2(uuid,uuid,jsonb,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'RPC exposed'; END IF;

 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,ot,public.fixture_lifecycle_expected(ot),'{"status":"bogus"}'); RAISE EXCEPTION 'invalid status accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN IF SQLERRM<>'LIFECYCLE_STATUS_INVALID' THEN RAISE; END IF; END;
 -- Audit failure must rollback the parent mutation rather than report false failure.
 SELECT count(*) INTO event_count FROM public.work_order_events WHERE work_order_id=ot;
 PERFORM set_config('mb13.fail_audit','on',false);
 BEGIN PERFORM public.motil_patch_work_order_preview_v2(org,ot,public.fixture_lifecycle_expected(ot),'{"title":"Must rollback"}'); RAISE EXCEPTION 'audit failure accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'fixture audit insert failed' THEN RAISE; END IF; END;
 PERFORM set_config('mb13.fail_audit','off',false);
 IF (SELECT title FROM public.maintenance_work_orders WHERE id=ot)<>'Revised' OR (SELECT count(*) FROM public.work_order_events WHERE work_order_id=ot)<>event_count THEN RAISE EXCEPTION 'atomic rollback broken'; END IF;
 -- Valid real start stamps only the first transition, never overwrites it.
 result:=public.motil_patch_work_order_preview_v2(org,ot,public.fixture_lifecycle_expected(ot),'{"status":"in_progress"}');
 SELECT start_date INTO start_stamp FROM maintenance_work_orders WHERE id=ot;
 IF result->>'status'<>'in_progress' OR start_stamp IS NULL THEN RAISE EXCEPTION 'real start not stamped'; END IF;
 result:=public.motil_patch_work_order_preview_v2(org,ot,public.fixture_lifecycle_expected(ot),'{"title":"Updated while running"}');
 IF (SELECT start_date FROM maintenance_work_orders WHERE id=ot) IS DISTINCT FROM start_stamp THEN RAISE EXCEPTION 'start timestamp changed'; END IF;
 IF public.motil_lifecycle_preview_ready_v2() THEN RAISE EXCEPTION 'review marker enabled by default'; END IF;
 RAISE NOTICE 'MB13_LIFECYCLE_SEQUENTIAL_OK';
END;$cases$;
