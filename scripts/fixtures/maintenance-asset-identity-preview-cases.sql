-- Fixture only. Override readiness solely in the disposable database.
DO $setup$
DECLARE o uuid:='00000000-0000-4000-8000-000000001400'; other_org uuid:='00000000-0000-4000-8000-000000001490'; a uuid:='00000000-0000-4000-8000-000000001411'; i int; row_id uuid;
BEGIN
 INSERT INTO cargos VALUES('00000000-0000-4000-8000-000000001401','Jefe de Planificación'),('00000000-0000-4000-8000-000000001402','Mecánico'),('00000000-0000-4000-8000-000000001403','Jefe de Taller Mina Peumo');
 INSERT INTO profiles VALUES
 (a,o,'manager','active','00000000-0000-4000-8000-000000001401'),
 ('00000000-0000-4000-8000-000000001412',o,'tecnico','active','00000000-0000-4000-8000-000000001402'),
 ('00000000-0000-4000-8000-000000001413',o,'manager','active','00000000-0000-4000-8000-000000001403');
 INSERT INTO role_matrix VALUES
 ('00000000-0000-4000-8000-000000001401','mant_operaciones','ED'),('00000000-0000-4000-8000-000000001402','mant_operaciones','ED'),('00000000-0000-4000-8000-000000001403','mant_operaciones','ED');
 INSERT INTO people VALUES
 ('00000000-0000-4000-8000-000000001421',o,a,'active'),
 ('00000000-0000-4000-8000-000000001422',o,'00000000-0000-4000-8000-000000001412','active'),
 ('00000000-0000-4000-8000-000000001423',o,'00000000-0000-4000-8000-000000001413','active');
 INSERT INTO canonical.assets VALUES
 ('00000000-0000-4000-8000-000000001431',o,'FIX-A','Exact reference',true,'valid','Peumo','fixture-a'),
 ('00000000-0000-4000-8000-000000001432',o,'FIX-B','Approved old ID',false,'valid','Peumo','fixture-b'),
 ('00000000-0000-4000-8000-000000001433',o,'FIX-C','Approved target',true,'valid','Peumo','fixture-c'),
 ('00000000-0000-4000-8000-000000001434',o,'FIX-D','Other active source',true,'valid','Don Jaime','fixture-d'),
 ('00000000-0000-4000-8000-000000001435',other_org,'FIX-E','Foreign target',true,'valid','Peumo','fixture-e'),
 ('00000000-0000-4000-8000-000000001436',o,'FIX-F','Invalid target',true,'invalid','Peumo','fixture-f'),
 ('00000000-0000-4000-8000-000000001437',o,'FIX-G','Active alias source',true,'valid','Peumo','fixture-g');
 INSERT INTO canonical.asset_identity_aliases VALUES
 ('00000000-0000-4000-8000-000000001439',o,'00000000-0000-4000-8000-000000001432','00000000-0000-4000-8000-000000001433',true,'exact physical reference','independent reviewed identity'),
 ('00000000-0000-4000-8000-000000001438',o,'00000000-0000-4000-8000-000000001437','00000000-0000-4000-8000-000000001433',true,'exact physical reference','independent reviewed identity');
 FOR i IN 1441..1456 LOOP
   row_id:=('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
   INSERT INTO public.maintenance_work_orders(id,organization_id,created_by,asset_id,status,timer_status,work_type,updated_at,workshop_site) VALUES(row_id,o,a,'00000000-0000-4000-8000-000000001431','open','idle','corrective','2026-12-25 10:00:00','Peumo');
 END LOOP;
 UPDATE maintenance_work_orders SET asset_id='00000000-0000-4000-8000-000000001432' WHERE id='00000000-0000-4000-8000-000000001442';
 UPDATE maintenance_work_orders SET created_by=NULL WHERE id='00000000-0000-4000-8000-000000001443';
 UPDATE maintenance_work_orders SET status='in_progress',timer_status='running' WHERE id='00000000-0000-4000-8000-000000001444';
 UPDATE maintenance_work_orders SET status='completed' WHERE id='00000000-0000-4000-8000-000000001445';
 UPDATE maintenance_work_orders SET work_type='general' WHERE id='00000000-0000-4000-8000-000000001446';
 UPDATE maintenance_work_orders SET asset_id=NULL WHERE id='00000000-0000-4000-8000-000000001447';
 INSERT INTO work_order_closure_cost_snapshots(work_order_id) VALUES('00000000-0000-4000-8000-000000001448');
 INSERT INTO stock_movements(work_order_id) VALUES('00000000-0000-4000-8000-000000001449');
 INSERT INTO work_order_events(organization_id,work_order_id,event_type,payload) VALUES(o,'00000000-0000-4000-8000-000000001450','execution_evidence_added','{}'),(o,'00000000-0000-4000-8000-000000001441','work_order_created','{}');
 UPDATE maintenance_work_orders SET asset_id='00000000-0000-4000-8000-000000001437' WHERE id='00000000-0000-4000-8000-000000001451';
 UPDATE maintenance_work_orders SET workshop_site='Don Jaime' WHERE id='00000000-0000-4000-8000-000000001452';
 UPDATE maintenance_work_orders SET asset_id='00000000-0000-4000-8000-000000001434' WHERE id='00000000-0000-4000-8000-000000001453';
END;$setup$;
DO $default$
DECLARE o uuid:='00000000-0000-4000-8000-000000001400'; w uuid:='00000000-0000-4000-8000-000000001441'; target uuid:='00000000-0000-4000-8000-000000001431';
BEGIN
 SET LOCAL ROLE service_role;PERFORM set_config('mb14.actor','00000000-0000-4000-8000-000000001411',true);
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,w,target,gen_random_uuid(),public.mb14_expected(w),'existing_canonical_reference','canonical.assets/'||target::text,'Verified fixture evidence');RAISE EXCEPTION 'MB14 default gate accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'CLOSE_PREVIEW_UNAVAILABLE' THEN RAISE;END IF;END;
 BEGIN PERFORM public.resolve_missing_work_order_asset_identity_v1(o,w,target,'00000000-0000-4000-8000-000000001411');RAISE EXCEPTION 'MB14 legacy execute accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 RESET ROLE;
END;$default$;
CREATE OR REPLACE FUNCTION public.motil_asset_identity_preview_ready_v1() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$;
DO $cases$
DECLARE o uuid:='00000000-0000-4000-8000-000000001400'; a uuid:='00000000-0000-4000-8000-000000001411'; target uuid:='00000000-0000-4000-8000-000000001431'; alias_target uuid:='00000000-0000-4000-8000-000000001433'; w uuid:='00000000-0000-4000-8000-000000001441'; w_alias uuid:='00000000-0000-4000-8000-000000001442'; expected jsonb; result jsonb; receipt bigint; req uuid:=gen_random_uuid(); err record; row_id uuid; note text:='Verified fixture evidence'; ref text:='canonical.assets/'||target::text;
BEGIN
 SET LOCAL ROLE service_role; PERFORM set_config('mb14.actor',a::text,true);
 expected:=public.mb14_expected(w);
 result:=public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,w,target,req,expected,'existing_canonical_reference',ref,note);
 receipt:=(result->>'event_id')::bigint;
 IF result->>'existing'<>'false' OR NOT EXISTS(SELECT 1 FROM maintenance_work_orders WHERE id=w AND canonical_asset_id=target AND asset_id=target AND cost_center_id IS NULL) THEN RAISE EXCEPTION 'MB14 exact correction failed';END IF;
 result:=public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,w,target,req,expected,'existing_canonical_reference',ref,note);
 IF result->>'existing'<>'true' OR (result->>'event_id')::bigint<>receipt THEN RAISE EXCEPTION 'MB14 exact retry failed';END IF;
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,w,target,req,expected,'existing_canonical_reference',ref,note||' changed'); RAISE EXCEPTION 'MB14 changed retry accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'ASSET_IDENTITY_ALREADY_RESOLVED' THEN RAISE;END IF;END;
 result:=public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,w_alias,alias_target,gen_random_uuid(),public.mb14_expected(w_alias),'approved_alias_reference','canonical.asset_identity_aliases/00000000-0000-4000-8000-000000001439',note);
 IF result->>'existing'<>'false' OR NOT EXISTS(SELECT 1 FROM maintenance_work_orders WHERE id=w_alias AND canonical_asset_id=alias_target AND asset_id='00000000-0000-4000-8000-000000001432') THEN RAISE EXCEPTION 'MB14 alias correction failed';END IF;
 -- All negative cases: exact source, no guesses, no frozen or execution evidence.
 FOR err IN SELECT * FROM (VALUES
 (1443,'CLOSE_ORDER_SCOPE_DENIED','42501'),(1444,'ASSET_IDENTITY_EXECUTION_OR_GENERAL_BLOCKED','55000'),(1445,'ASSET_IDENTITY_EXECUTION_OR_GENERAL_BLOCKED','55000'),(1446,'ASSET_IDENTITY_EXECUTION_OR_GENERAL_BLOCKED','55000'),(1447,'ASSET_IDENTITY_VERIFIED_SOURCE_REQUIRED','55000'),(1448,'ASSET_IDENTITY_SNAPSHOT_EXISTS','55000'),(1449,'ASSET_IDENTITY_LINKED_EVIDENCE_EXISTS','55000'),(1450,'ASSET_IDENTITY_LINKED_EVIDENCE_EXISTS','55000')
 ) q(n,message,code) LOOP
   row_id:=('00000000-0000-4000-8000-'||lpad(err.n::text,12,'0'))::uuid;
   BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,target,gen_random_uuid(),public.mb14_expected(row_id),'existing_canonical_reference',ref,note);RAISE EXCEPTION 'MB14 blocked case passed';EXCEPTION WHEN OTHERS THEN IF SQLSTATE<>err.code OR SQLERRM<>err.message THEN RAISE;END IF;END;
 END LOOP;
 row_id:='00000000-0000-4000-8000-000000001451';
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,'00000000-0000-4000-8000-000000001437',gen_random_uuid(),public.mb14_expected(row_id),'existing_canonical_reference','canonical.assets/00000000-0000-4000-8000-000000001437',note);RAISE EXCEPTION 'MB14 active alias chain accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'ASSET_IDENTITY_ALIAS_CHAIN_BLOCKED' THEN RAISE;END IF;END;
 row_id:='00000000-0000-4000-8000-000000001454';
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,'00000000-0000-4000-8000-000000001435',gen_random_uuid(),public.mb14_expected(row_id),'existing_canonical_reference','canonical.assets/00000000-0000-4000-8000-000000001435',note);RAISE EXCEPTION 'MB14 foreign asset accepted';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'ASSET_IDENTITY_TARGET_DENIED' THEN RAISE;END IF;END;
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,'00000000-0000-4000-8000-000000001436',gen_random_uuid(),public.mb14_expected(row_id),'existing_canonical_reference','canonical.assets/00000000-0000-4000-8000-000000001436',note);RAISE EXCEPTION 'MB14 invalid asset accepted';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'ASSET_IDENTITY_TARGET_DENIED' THEN RAISE;END IF;END;
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,target,gen_random_uuid(),'{}','existing_canonical_reference',ref,note);RAISE EXCEPTION 'MB14 stale accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'ASSET_IDENTITY_PREIMAGE_CHANGED' THEN RAISE;END IF;END;
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,target,gen_random_uuid(),public.mb14_expected(row_id),'existing_canonical_reference','guessed reference',note);RAISE EXCEPTION 'MB14 guessed ref accepted';EXCEPTION WHEN object_not_in_prerequisite_state THEN IF SQLERRM<>'ASSET_IDENTITY_VERIFIED_SOURCE_REQUIRED' THEN RAISE;END IF;END;
 PERFORM set_config('mb14.event_fault','true',true);expected:=public.mb14_expected(row_id);
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,target,gen_random_uuid(),expected,'existing_canonical_reference',ref,note);RAISE EXCEPTION 'MB14 expected fault';EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'MB14_EVENT_FAILURE' THEN RAISE;END IF;END;
 PERFORM set_config('mb14.event_fault','false',true);
 IF public.mb14_expected(row_id) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'MB14 partial identity update';END IF;
 PERFORM set_config('mb14.actor','00000000-0000-4000-8000-000000001412',true);
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,target,gen_random_uuid(),expected,'existing_canonical_reference',ref,note);RAISE EXCEPTION 'MB14 mechanic ED accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 PERFORM set_config('mb14.actor','00000000-0000-4000-8000-000000001413',true);
 row_id:='00000000-0000-4000-8000-000000001452';
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,target,gen_random_uuid(),public.mb14_expected(row_id),'existing_canonical_reference',ref,note);RAISE EXCEPTION 'MB14 cross workshop OT accepted';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_WORKSHOP_DENIED' THEN RAISE;END IF;END;
 row_id:='00000000-0000-4000-8000-000000001453';
 BEGIN PERFORM public.motil_resolve_missing_work_order_asset_identity_preview_v2(o,row_id,'00000000-0000-4000-8000-000000001434',gen_random_uuid(),public.mb14_expected(row_id),'existing_canonical_reference','canonical.assets/00000000-0000-4000-8000-000000001434',note);RAISE EXCEPTION 'MB14 cross workshop target accepted';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'CLOSE_WORKSHOP_DENIED' THEN RAISE;END IF;END;
 RESET ROLE;
 IF has_function_privilege('authenticated','public.motil_resolve_missing_work_order_asset_identity_preview_v2(uuid,uuid,uuid,uuid,jsonb,text,text,text)','execute') THEN RAISE EXCEPTION 'MB14 public execute';END IF;
 RAISE NOTICE 'MB14_IDENTITY_CASES_OK';
END;$cases$;

