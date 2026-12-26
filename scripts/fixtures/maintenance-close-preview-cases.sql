-- Disposable fixture scenarios. Do not execute on any live database.
DO $case$
DECLARE o uuid:='00000000-0000-0000-0000-000000001001'; a uuid:='00000000-0000-0000-0000-000000001002'; pe uuid:='00000000-0000-0000-0000-000000001003'; wo uuid; evid uuid; req uuid; asset uuid:=gen_random_uuid(); photo jsonb; result jsonb; sig jsonb; first_id text; stage text; path text; count_before integer;
BEGIN
 PERFORM set_config('mb09.actor',a::text,true);
 INSERT INTO public.profiles(id,organization_id,role,status) VALUES(a,o,'tecnico','active');
 INSERT INTO public.people(id,organization_id,profile_id,employment_status) VALUES(pe,o,a,'active');
 FOREACH stage IN ARRAY ARRAY['marker_disabled','atomic_fluid_rollback','atomic_photo_rollback','signature_replaced','linked_close_and_retry','postclose_correction','cycle_changed','photo_conflict'] LOOP
   wo:=gen_random_uuid();evid:=gen_random_uuid();req:=gen_random_uuid();
   INSERT INTO public.maintenance_work_orders(id,organization_id,created_by,assigned_person_id,canonical_asset_id,work_type,status,timer_status,actual_duration_hours) VALUES(wo,o,a,pe,asset,'general','in_progress','idle',1);
   INSERT INTO public.work_order_final_cost_v1(organization_id,work_order_id,external_cost_basis,total_cost) VALUES(o,wo,'none',0);
   path:=o::text||'/'||wo::text||'/'||evid::text||'.jpg';
   IF stage='marker_disabled' THEN
     BEGIN PERFORM public.motil_close_work_order_preview_v1(o,wo,req,0); RAISE EXCEPTION 'marker bypass'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_PREVIEW_UNAVAILABLE' THEN RAISE; END IF; END;
     -- Only CI/local fixture may override this marker. The review SQL remains false.
     EXECUTE 'CREATE OR REPLACE FUNCTION public.motil_atomic_close_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='''' AS ''SELECT true''';
   ELSIF stage='atomic_fluid_rollback' THEN
     PERFORM set_config('mb10.event_fault','fluid_usage_reported',true);
     BEGIN PERFORM public.motil_record_fluid_usage_v2(o,wo,'{"fluid_name":"fixture","quantity_liters":2,"recovered_waste_liters":1}'); RAISE EXCEPTION 'unexpected fluid success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE; END IF; END;
     PERFORM set_config('mb10.event_fault','',true);
     IF EXISTS(SELECT 1 FROM maintenance_fluid_usage_records WHERE work_order_id=wo) OR EXISTS(SELECT 1 FROM maintenance_waste_records WHERE work_order_id=wo) OR EXISTS(SELECT 1 FROM work_order_events WHERE work_order_id=wo) THEN RAISE EXCEPTION 'partial fluid commit'; END IF;
   ELSIF stage='atomic_photo_rollback' THEN
     PERFORM set_config('mb10.event_fault','execution_evidence_added',true);
     BEGIN PERFORM public.motil_commit_work_order_photo_v2(o,wo,evid,path,'fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct'); RAISE EXCEPTION 'unexpected photo success'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB10_INJECTED_EVENT_FAILURE' THEN RAISE; END IF; END;
     PERFORM set_config('mb10.event_fault','',true);
     IF EXISTS(SELECT 1 FROM work_order_evidence_files WHERE work_order_id=wo) OR EXISTS(SELECT 1 FROM work_order_events WHERE work_order_id=wo) THEN RAISE EXCEPTION 'partial photo commit'; END IF;
   ELSE
     photo:=public.motil_commit_work_order_photo_v2(o,wo,evid,path,'fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct');
     IF stage='photo_conflict' THEN
       photo:=public.motil_commit_work_order_photo_v2(o,wo,evid,path,'fixture.jpg','image/jpeg',100,NULL,NULL,'signed_direct');
       IF photo->>'duplicate'<>'true' THEN RAISE EXCEPTION 'photo retry did not reuse receipt'; END IF;
       BEGIN PERFORM public.motil_commit_work_order_photo_v2(o,wo,evid,path,'fixture.jpg','image/jpeg',101,NULL,NULL,'signed_direct'); RAISE EXCEPTION 'photo conflict accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_PHOTO_REQUEST_CONFLICT' THEN RAISE; END IF; END;
       IF (SELECT count(*) FROM work_order_events WHERE work_order_id=wo AND event_type='execution_evidence_added')<>1 THEN RAISE EXCEPTION 'photo duplicated'; END IF;
     ELSE
       result:=public.motil_record_fluid_usage_v2(o,wo,'{"fluid_name":"fixture","quantity_liters":2,"recovered_waste_liters":1}');
       IF result->>'inventoryMutated'<>'false' OR result->>'linkedWasteCreated'<>'true' THEN RAISE EXCEPTION 'incorrect fluid receipt'; END IF;
       result:=public.motil_declare_fluid_closure_v2(o,wo,true,'linked',NULL,false);
       IF result->>'declaration_version'<>'v2' OR result->'evidence_signature' IS DISTINCT FROM public.motil_fluid_signature_v2(o,wo) THEN RAISE EXCEPTION 'declaration not frozen'; END IF;
       IF stage='signature_replaced' THEN
         UPDATE maintenance_fluid_usage_records SET fluid_name='changed' WHERE work_order_id=wo;
         BEGIN PERFORM public.motil_close_work_order_preview_v1(o,wo,req,0); RAISE EXCEPTION 'stale signature accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_FLUID_DECLARATION_STALE' THEN RAISE; END IF; END;
       ELSE
         result:=public.motil_close_work_order_preview_v1(o,wo,req,0);first_id:=result->>'event_id';
         IF result->>'idempotent'<>'false' THEN RAISE EXCEPTION 'unexpected idempotent result'; END IF;
         result:=public.motil_close_work_order_preview_v1(o,wo,req,0);
         IF result->>'idempotent'<>'true' OR result->>'event_id' IS DISTINCT FROM first_id THEN RAISE EXCEPTION 'receipt retry mismatch'; END IF;
         IF (SELECT count(*) FROM work_order_closure_cost_snapshots WHERE work_order_id=wo)<>1 THEN RAISE EXCEPTION 'cost duplicated'; END IF;
         IF stage='postclose_correction' THEN
           BEGIN PERFORM public.motil_record_fluid_usage_v2(o,wo,'{"fluid_name":"fixture","quantity_liters":1}'); RAISE EXCEPTION 'late writer accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_ORDER_NOT_IN_PROGRESS' THEN RAISE; END IF; END;
           SELECT payload->'fluid_evidence_signature' INTO sig FROM work_order_events WHERE id=first_id::bigint;
           UPDATE maintenance_waste_records SET status='stored',updated_at=clock_timestamp() WHERE work_order_id=wo;
           result:=public.motil_declare_fluid_closure_v2(o,wo,true,'linked','fixture postclose correction',true);
           IF result->>'declaration_post_close'<>'true' OR sig IS DISTINCT FROM (SELECT payload->'fluid_evidence_signature' FROM work_order_events WHERE id=first_id::bigint) THEN RAISE EXCEPTION 'closure signature rewritten'; END IF;
         ELSIF stage='cycle_changed' THEN
           UPDATE maintenance_work_orders SET status='in_progress',closed_at=NULL,closed_by=NULL WHERE id=wo;
           BEGIN PERFORM public.motil_close_work_order_preview_v1(o,wo,gen_random_uuid(),0); RAISE EXCEPTION 'stale cycle accepted'; EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'CLOSE_CYCLE_CHANGED' THEN RAISE; END IF; END;
           -- Prepare a fresh declaration and request bound to cycle 1.
           PERFORM public.motil_declare_fluid_closure_v2(o,wo,true,'linked',NULL,false);
           result:=public.motil_close_work_order_preview_v1(o,wo,gen_random_uuid(),1);
           IF (SELECT count(*) FROM work_order_closure_cost_snapshots WHERE work_order_id=wo)<>2 THEN RAISE EXCEPTION 'missing second closure'; END IF;
         END IF;
       END IF;
     END IF;
   END IF;
   RAISE NOTICE 'MB10 PASS %',stage;
 END LOOP;
 IF has_function_privilege('authenticated','public.motil_close_work_order_preview_v1(uuid,uuid,uuid,integer)','execute')
 OR has_function_privilege('service_role','public.close_work_order_safely_v2(uuid,uuid,uuid,numeric,text,text,boolean,boolean)','execute')
 OR has_function_privilege('authenticated','public.motil_record_fluid_usage_v2(uuid,uuid,jsonb)','execute')
 OR has_function_privilege('authenticated','public.motil_commit_work_order_photo_v2(uuid,uuid,uuid,text,text,text,bigint,text,timestamptz,text)','execute')
 THEN RAISE EXCEPTION 'invalid grants'; END IF;
END;$case$;
