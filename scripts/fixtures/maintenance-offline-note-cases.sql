DO $mb13$
DECLARE org uuid:='00000000-0000-0000-0000-000000005001'; actor uuid:='00000000-0000-0000-0000-000000005002'; head_actor uuid:='00000000-0000-0000-0000-000000005007'; a uuid:='00000000-0000-0000-0000-000000005011'; b uuid:='00000000-0000-0000-0000-000000005012'; c uuid:='00000000-0000-0000-0000-000000005013'; op text:='aaaaaaaa-bbbb-4444-8000-cccccccccccc'; stamp text:=to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'); first_data jsonb; second_data jsonb;
BEGIN
 SET LOCAL ROLE service_role;PERFORM set_config('mb09.actor',actor::text,true);
 first_data:=public.motil_append_offline_note_preview_v1(org,a,upper(op),'Nota original',stamp);
 IF first_data->>'ok'<>'true' OR first_data ? 'duplicate' THEN RAISE EXCEPTION 'new receipt wrong'; END IF;
 second_data:=public.motil_append_offline_note_preview_v1(org,a,op,'Nota original',stamp);
 IF second_data->>'duplicate'<>'true' OR second_data->>'eventId' IS DISTINCT FROM first_data->>'eventId' THEN RAISE EXCEPTION 'duplicate receipt changed'; END IF;
 BEGIN PERFORM public.motil_append_offline_note_preview_v1(org,a,op,'Changed',stamp);RAISE EXCEPTION 'changed payload passed';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'OFFLINE_NOTE_CONFLICT' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_append_offline_note_preview_v1(org,b,op,'Nota original',stamp);RAISE EXCEPTION 'wrong OT passed';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'OFFLINE_NOTE_CONFLICT' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_append_offline_note_preview_v1(org,c,'aaaaaaaa-bbbb-4444-8000-dddddddddddd','New terminal',stamp);RAISE EXCEPTION 'terminal accepted';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'OFFLINE_NOTE_ORDER_CLOSED' THEN RAISE; END IF; END;
 BEGIN PERFORM public.motil_append_offline_note_preview_v1(org,b,'aaaaaaaa-bbbb-4444-8000-dddddddddddd','Future', (now()+interval '1 day')::text);RAISE EXCEPTION 'future accepted';EXCEPTION WHEN SQLSTATE '55000' THEN IF SQLERRM<>'OFFLINE_NOTE_CAPTURE_OUT_OF_RANGE' THEN RAISE; END IF; END;
 RESET ROLE;UPDATE public.maintenance_work_orders SET status='completed' WHERE id=a;
 SET LOCAL ROLE service_role;PERFORM set_config('mb09.actor',actor::text,true);
 second_data:=public.motil_append_offline_note_preview_v1(org,a,op,'Nota original',stamp);
 IF second_data->>'duplicate'<>'true' OR second_data->>'eventId' IS DISTINCT FROM first_data->>'eventId' THEN RAISE EXCEPTION 'terminal replay changed'; END IF;
 PERFORM set_config('mb09.actor',head_actor::text,true);
 BEGIN PERFORM public.motil_append_offline_note_preview_v1(org,a,op,'Nota original',stamp);RAISE EXCEPTION 'cross workshop passed';EXCEPTION WHEN SQLSTATE '42501' THEN IF SQLERRM<>'CLOSE_WORKSHOP_DENIED' THEN RAISE; END IF; END;
 second_data:=public.motil_append_offline_note_preview_v1(org,b,'aaaaaaaa-bbbb-4444-8000-ffffffffffff','Nota taller',stamp);
 IF second_data->>'ok'<>'true' THEN RAISE EXCEPTION 'same workshop denied'; END IF;
 RESET ROLE;
 IF (SELECT count(*) FROM public.work_order_events WHERE source_table='motil_offline_note')<>2 THEN RAISE EXCEPTION 'unexpected event count'; END IF;
 IF (SELECT count(*) FROM public.work_order_closure_cost_snapshots)<>2 OR (SELECT sum(total_cost) FROM public.work_order_closure_cost_snapshots)<>44 THEN RAISE EXCEPTION 'snapshot changed'; END IF;
END;$mb13$;
SELECT 'MB13_OFFLINE_NOTE_NATIVE_CASES_PASS' AS marker WHERE (SELECT count(*) FROM public.work_order_events WHERE source_table='motil_offline_note')=2;

