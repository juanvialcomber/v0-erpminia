-- MB-13 standalone fixture: role, preimage, conflict, window, rollback and gate.
DO $setup$
BEGIN
 INSERT INTO cargos VALUES('00000000-0000-4000-8000-000000001301','Jefe de Planificación'),('00000000-0000-4000-8000-000000001302','Mecánico'),('00000000-0000-4000-8000-000000001303','JEFE ADM.'),('00000000-0000-4000-8000-000000001304','Jefe de Taller Mina Peumo');
 INSERT INTO profiles VALUES
 ('00000000-0000-4000-8000-000000001311','00000000-0000-4000-8000-000000001300','manager','active','00000000-0000-4000-8000-000000001301'),
 ('00000000-0000-4000-8000-000000001312','00000000-0000-4000-8000-000000001300','tecnico','active','00000000-0000-4000-8000-000000001302'),
 ('00000000-0000-4000-8000-000000001313','00000000-0000-4000-8000-000000001300','manager','active','00000000-0000-4000-8000-000000001303'),
 ('00000000-0000-4000-8000-000000001314','00000000-0000-4000-8000-000000001300','manager','active','00000000-0000-4000-8000-000000001304'),
 ('00000000-0000-4000-8000-000000001315','00000000-0000-4000-8000-000000001300','tecnico','inactive','00000000-0000-4000-8000-000000001302');
 INSERT INTO role_matrix VALUES
 ('00000000-0000-4000-8000-000000001301','mant_operaciones','ED'),('00000000-0000-4000-8000-000000001301','mant_recursos','ED'),
 ('00000000-0000-4000-8000-000000001302','mant_operaciones','ED'),('00000000-0000-4000-8000-000000001303','mant_recursos','ED'),('00000000-0000-4000-8000-000000001304','mant_operaciones','ED');
 INSERT INTO people VALUES
 ('00000000-0000-4000-8000-000000001321','00000000-0000-4000-8000-000000001300','00000000-0000-4000-8000-000000001311','active','Planificador','Planificador'),
 ('00000000-0000-4000-8000-000000001322','00000000-0000-4000-8000-000000001300','00000000-0000-4000-8000-000000001312','active','Mecánico Mina Peumo','Mecánico'),
 ('00000000-0000-4000-8000-000000001324','00000000-0000-4000-8000-000000001300','00000000-0000-4000-8000-000000001314','active','Jefe Taller Peumo','Jefe Taller'),
 ('00000000-0000-4000-8000-000000001325','00000000-0000-4000-8000-000000001300','00000000-0000-4000-8000-000000001315','inactive','Mecánico','Inactivo');
 INSERT INTO canonical.assets VALUES ('00000000-0000-4000-8000-000000001331','00000000-0000-4000-8000-000000001300'),('00000000-0000-4000-8000-000000001332','00000000-0000-4000-8000-000000001300');
 INSERT INTO maintenance_work_orders(id,organization_id,created_by,work_order_number,status,scheduled_date,canonical_asset_id,asset_id,updated_at,timer_status,total_timer_seconds,workshop_site) VALUES
 ('00000000-0000-4000-8000-000000001341','00000000-0000-4000-8000-000000001300','00000000-0000-4000-8000-000000001311','FIX-1','open','2026-12-26','00000000-0000-4000-8000-000000001331','00000000-0000-4000-8000-000000001333','2026-12-25 10:00:00','idle',0,'Peumo'),
 ('00000000-0000-4000-8000-000000001342','00000000-0000-4000-8000-000000001300','00000000-0000-4000-8000-000000001311','FIX-2','open','2026-12-28','00000000-0000-4000-8000-000000001331',NULL,'2026-12-25 10:00:00','idle',0,'Don Jaime'),
 ('00000000-0000-4000-8000-000000001343','00000000-0000-4000-8000-000000001300','00000000-0000-4000-8000-000000001311','FIX-3','in_progress','2026-12-25','00000000-0000-4000-8000-000000001332',NULL,'2026-12-25 10:00:00','running',0,'Peumo');
END;$setup$;
DO $default$
DECLARE o uuid:='00000000-0000-4000-8000-000000001300'; w uuid:='00000000-0000-4000-8000-000000001341';
BEGIN
 SET LOCAL ROLE service_role; PERFORM set_config('mb13.actor','00000000-0000-4000-8000-000000001311',true);
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-27',NULL,public.mb13_expected(w));RAISE EXCEPTION 'MB13 default gate accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'CLOSE_PREVIEW_UNAVAILABLE' THEN RAISE;END IF; END;
 RESET ROLE;
END;$default$;
-- Only this disposable test overrides preview readiness.
CREATE OR REPLACE FUNCTION public.motil_planning_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$;
DO $cases$
DECLARE o uuid:='00000000-0000-4000-8000-000000001300'; a uuid:='00000000-0000-4000-8000-000000001311'; person uuid:='00000000-0000-4000-8000-000000001322'; w uuid:='00000000-0000-4000-8000-000000001341'; w2 uuid:='00000000-0000-4000-8000-000000001342'; w3 uuid:='00000000-0000-4000-8000-000000001343'; asset uuid:='00000000-0000-4000-8000-000000001331'; expected jsonb; result jsonb;
BEGIN
 SET LOCAL ROLE service_role;PERFORM set_config('mb13.actor',a::text,true);
 expected:=public.mb13_expected(w);
 result:=public.motil_planning_replan_preview_v1(o,w,'2026-12-27',person,expected);
 IF result->>'event_id' IS NULL OR result->'workOrder'->>'assigned_person_id'<>person::text THEN RAISE EXCEPTION 'MB13 replan failed';END IF;
 IF NOT EXISTS(SELECT 1 FROM work_order_events WHERE work_order_id=w AND actor_id=a AND payload->'previous'=expected) THEN RAISE EXCEPTION 'MB13 missing exact preimage event'; END IF;
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-29',person,expected);RAISE EXCEPTION 'MB13 stale accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'PLANNING_PREIMAGE_CHANGED' THEN RAISE;END IF;END;
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-28',person,public.mb13_expected(w));RAISE EXCEPTION 'MB13 asset conflict accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'PLANNING_ASSET_DOUBLE_BOOKED' THEN RAISE;END IF;END;
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w3,'2026-12-29',person,public.mb13_expected(w3));RAISE EXCEPTION 'MB13 running accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'PLANNING_ORDER_NOT_REPLANNABLE' THEN RAISE;END IF;END;
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-29','00000000-0000-4000-8000-000000001325',public.mb13_expected(w));RAISE EXCEPTION 'MB13 inactive person accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'PLANNING_ASSIGNEE_UNAVAILABLE' THEN RAISE;END IF;END;
 result:=public.motil_planning_window_preview_v1(o,'asset',asset,'2026-12-27','2026-12-27','unavailable','Actual maintenance');
 IF result->>'conflictCount'<>'1' OR result->>'alreadyRecorded'<>'false' THEN RAISE EXCEPTION 'MB13 real unavailable not recorded';END IF;
 result:=public.motil_planning_window_preview_v1(o,'asset',asset,'2026-12-27','2026-12-27','unavailable','Actual maintenance');
 IF result->>'alreadyRecorded'<>'true' THEN RAISE EXCEPTION 'MB13 duplicate window';END IF;
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-27',NULL,public.mb13_expected(w));RAISE EXCEPTION 'MB13 unavailable ignored';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'PLANNING_RESOURCE_UNAVAILABLE' THEN RAISE;END IF;END;
 PERFORM set_config('mb13.event_fault','true',true);expected:=public.mb13_expected(w);
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-29',person,expected);RAISE EXCEPTION 'MB13 expected event fault';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB13_EVENT_FAILURE' THEN RAISE;END IF;END;
 PERFORM set_config('mb13.event_fault','false',true);
 IF public.mb13_expected(w) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'MB13 replan partial';END IF;
 PERFORM set_config('mb13.actor','00000000-0000-4000-8000-000000001312',true);
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-29',person,expected);RAISE EXCEPTION 'MB13 mechanic ED accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM public.motil_planning_window_preview_v1(o,'asset',asset,'2026-12-29','2026-12-29','unavailable',NULL);RAISE EXCEPTION 'MB13 mechanic window accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('mb13.actor','00000000-0000-4000-8000-000000001313',true);
 PERFORM public.motil_planning_window_preview_v1(o,'person',person,'2026-12-30','2026-12-30','unavailable',NULL);
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w,'2026-12-29',person,expected);RAISE EXCEPTION 'MB13 resource editor replan accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('mb13.actor','00000000-0000-4000-8000-000000001314',true);
 BEGIN PERFORM public.motil_planning_replan_preview_v1(o,w2,'2026-12-29',person,public.mb13_expected(w2));RAISE EXCEPTION 'MB13 cross mine accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RESET ROLE;
 IF has_function_privilege('authenticated','public.motil_planning_replan_preview_v1(uuid,uuid,date,uuid,jsonb)','execute') THEN RAISE EXCEPTION 'MB13 public execute';END IF;
 RAISE NOTICE 'MB13_PLANNING_CASES_OK';
END;$cases$;

