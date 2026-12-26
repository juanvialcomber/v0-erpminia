-- MB-12 REVIEW ONLY. Native disposable fixture, intentionally refuses non-fixture databases.
BEGIN;
DO $gate$ BEGIN
 IF current_database()<>'motil_mb12_external_fixture' THEN RAISE EXCEPTION 'MB12_REVIEW_ONLY'; END IF;
 IF to_regprocedure('public.motil_assert_workshop_scope_preview_v1(uuid,uuid,uuid)') IS NULL OR to_regprocedure('public.motil_lock_execution_writer_v1(uuid,uuid)') IS NULL THEN RAISE EXCEPTION 'MB12_WORKSHOP_PREIMAGE_REQUIRED'; END IF;
 IF position('PERFORM public.motil_assert_workshop_scope_preview_v1(p_org,p_ot,a);' in pg_get_functiondef('public.motil_lock_execution_writer_v1(uuid,uuid)'::regprocedure))=0 THEN RAISE EXCEPTION 'MB12_WORKSHOP_PREIMAGE_REQUIRED'; END IF;
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='motil_external_cost_writer' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'dedicated writer role required'; END IF;
 IF pg_has_role('service_role','motil_external_cost_writer','MEMBER') OR pg_has_role('authenticated','motil_external_cost_writer','MEMBER') OR pg_has_role('anon','motil_external_cost_writer','MEMBER') THEN RAISE EXCEPTION 'writer role must not be assumable'; END IF;
END;$gate$;
SET LOCAL search_path=public,canonical,intelligence,pg_temp;
-- Preserve the final cost view and its genuine conflict guard unchanged.
CREATE OR REPLACE VIEW public.work_order_cost_summary WITH (security_invoker=true) AS
SELECT f.work_order_id,f.organization_id,f.canonical_asset_id,
 CASE WHEN f.status='completed' THEN s.parts_cost ELSE f.parts_cost END AS parts_cost,
 CASE WHEN f.status='completed' THEN s.labor_cost ELSE f.labor_cost END AS labor_cost,
 CASE WHEN f.status='completed' THEN s.effective_external_cost ELSE f.effective_external_cost END AS external_cost,
 CASE WHEN f.status='completed' THEN s.total_cost ELSE f.total_cost END AS total_cost
FROM public.work_order_final_cost_v1 f
LEFT JOIN LATERAL (SELECT c.parts_cost,c.labor_cost,c.effective_external_cost,c.total_cost FROM public.work_order_closure_cost_snapshots c WHERE c.organization_id=f.organization_id AND c.work_order_id=f.work_order_id AND f.status='completed' ORDER BY c.closure_sequence DESC LIMIT 1) s ON true;
CREATE OR REPLACE FUNCTION public.get_work_order_cost_summary(p_organization_id uuid,p_work_order_id uuid)
RETURNS TABLE(parts_cost numeric,labor_cost numeric,external_cost numeric,total_cost numeric,pending_parts integer,open_labor_entries integer)
LANGUAGE sql SECURITY INVOKER SET search_path=public,pg_temp AS $fn$
 SELECT s.parts_cost,s.labor_cost,s.external_cost,s.total_cost,f.pending_parts,f.open_labor_entries
 FROM public.work_order_cost_summary s JOIN public.work_order_final_cost_v1 f USING(organization_id,work_order_id)
 WHERE s.organization_id=p_organization_id AND s.work_order_id=p_work_order_id
$fn$;
CREATE OR REPLACE VIEW intelligence.cost_center_financials AS
 WITH cc AS (
         SELECT c.organization_id,
            c.id AS canonical_cost_center_id,
            c.cost_center_code,
            c.name,
            c.full_path,
            c.parent_code,
            c.center_type,
            c.is_active,
            p.id AS public_cost_center_id,
            COALESCE(p.budget_annual, 0::numeric) AS budget_annual,
            COALESCE(p.budget_used, 0::numeric) AS legacy_budget_used
           FROM canonical.cost_centers c
             LEFT JOIN cost_centers p ON p.organization_id = c.organization_id AND upper(TRIM(BOTH FROM p.code)) = upper(TRIM(BOTH FROM c.cost_center_code))
          WHERE c.is_active = true
        ), actual_costs AS (
         SELECT cost_center_actual_costs.organization_id,
            upper(TRIM(BOTH FROM cost_center_actual_costs.cost_center_code)) AS cost_center_code,
            count(*) AS transaction_count,
            COALESCE(sum(cost_center_actual_costs.total_cost), 0::numeric) AS actual_cost,
            max(cost_center_actual_costs.transaction_date) AS last_actual_cost_date
           FROM intelligence.cost_center_actual_costs
          GROUP BY cost_center_actual_costs.organization_id, (upper(TRIM(BOTH FROM cost_center_actual_costs.cost_center_code)))
        ), commitments AS (
         SELECT cost_center_purchase_orders.organization_id,
            upper(TRIM(BOTH FROM cost_center_purchase_orders.cost_center_code)) AS cost_center_code,
            count(DISTINCT cost_center_purchase_orders.purchase_order_id) AS purchase_order_count,
            COALESCE(sum(cost_center_purchase_orders.committed_amount), 0::numeric) AS purchase_commitments,
            max(cost_center_purchase_orders.order_date) AS last_purchase_order_date
           FROM intelligence.cost_center_purchase_orders
          GROUP BY cost_center_purchase_orders.organization_id, (upper(TRIM(BOTH FROM cost_center_purchase_orders.cost_center_code)))
        ), work_order_costs AS (
         SELECT wo.organization_id,
            upper(TRIM(BOTH FROM pc.code)) AS cost_center_code,
            count(DISTINCT wo.id) AS work_order_count,
            CASE WHEN count(*) FILTER (WHERE wc.total_cost IS NULL)>0 THEN NULL::numeric ELSE COALESCE(sum(wc.total_cost),0::numeric) END AS work_order_cost,
            count(*) FILTER (WHERE wc.total_cost IS NULL) AS unresolved_work_order_count,
            max(COALESCE(wo.closed_at, wo.updated_at::timestamp with time zone)) AS last_work_order_activity
           FROM maintenance_work_orders wo
             JOIN cost_centers pc ON pc.id = wo.cost_center_id AND pc.organization_id = wo.organization_id
             LEFT JOIN work_order_cost_summary wc ON wc.work_order_id = wo.id AND wc.organization_id = wo.organization_id
          GROUP BY wo.organization_id, (upper(TRIM(BOTH FROM pc.code)))
        )
 SELECT cc.organization_id,
    cc.canonical_cost_center_id,
    cc.public_cost_center_id,
    cc.cost_center_code,
    cc.name,
    cc.full_path,
    cc.parent_code,
    cc.center_type,
    cc.budget_annual,
    cc.legacy_budget_used,
    COALESCE(ac.actual_cost, 0::numeric) AS actual_cost,
    (CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE COALESCE(woc.work_order_cost,0::numeric) END) AS work_order_cost,
    COALESCE(cm.purchase_commitments, 0::numeric) AS purchase_commitments,
    COALESCE(ac.actual_cost, 0::numeric) + (CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE COALESCE(woc.work_order_cost,0::numeric) END) AS operational_cost,
    CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE GREATEST(cc.budget_annual - (COALESCE(ac.actual_cost, 0::numeric) + (CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE COALESCE(woc.work_order_cost,0::numeric) END)), 0::numeric) END AS budget_available,
        CASE
            WHEN cc.budget_annual > 0::numeric THEN round((COALESCE(ac.actual_cost, 0::numeric) + (CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE COALESCE(woc.work_order_cost,0::numeric) END)) / cc.budget_annual * 100::numeric, 2)
            ELSE NULL::numeric
        END AS budget_usage_pct,
    COALESCE(ac.transaction_count, 0::bigint) AS transaction_count,
    COALESCE(cm.purchase_order_count, 0::bigint) AS purchase_order_count,
    COALESCE(woc.work_order_count, 0::bigint) AS work_order_count,
    ac.last_actual_cost_date,
    cm.last_purchase_order_date,
    woc.last_work_order_activity,
        CASE
            WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN 'unresolved_work_order_costs'::text
            WHEN cc.budget_annual > 0::numeric AND (COALESCE(ac.actual_cost, 0::numeric) + (CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE COALESCE(woc.work_order_cost,0::numeric) END)) > cc.budget_annual THEN 'over_budget'::text
            WHEN cc.budget_annual > 0::numeric AND (COALESCE(ac.actual_cost, 0::numeric) + (CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE COALESCE(woc.work_order_cost,0::numeric) END)) >= (cc.budget_annual * 0.85) THEN 'warning'::text
            WHEN (COALESCE(ac.actual_cost, 0::numeric) + (CASE WHEN COALESCE(woc.unresolved_work_order_count,0)>0 THEN NULL::numeric ELSE COALESCE(woc.work_order_cost,0::numeric) END)) = 0::numeric AND COALESCE(cm.purchase_commitments, 0::numeric) = 0::numeric THEN 'inactive'::text
            ELSE 'healthy'::text
        END AS financial_status,
    COALESCE(woc.unresolved_work_order_count,0::bigint) AS unresolved_work_order_count
   FROM cc
     LEFT JOIN actual_costs ac ON ac.organization_id = cc.organization_id AND ac.cost_center_code = upper(TRIM(BOTH FROM cc.cost_center_code))
     LEFT JOIN commitments cm ON cm.organization_id = cc.organization_id AND cm.cost_center_code = upper(TRIM(BOTH FROM cc.cost_center_code))
     LEFT JOIN work_order_costs woc ON woc.organization_id = cc.organization_id AND woc.cost_center_code = upper(TRIM(BOTH FROM cc.cost_center_code));
CREATE OR REPLACE VIEW intelligence.finance_overview AS
SELECT organization_id,count(*) AS active_cost_centers,
 CASE WHEN bool_or(unresolved_work_order_count>0) THEN NULL::bigint ELSE count(*) FILTER (WHERE operational_cost>0 OR purchase_commitments>0) END AS cost_centers_with_activity,
 COALESCE(sum(budget_annual),0::numeric) AS total_budget,
 COALESCE(sum(actual_cost),0::numeric) AS total_actual_cost,
 CASE WHEN bool_or(unresolved_work_order_count>0) THEN NULL::numeric ELSE COALESCE(sum(work_order_cost),0::numeric) END AS total_work_order_cost,
 CASE WHEN bool_or(unresolved_work_order_count>0) THEN NULL::numeric ELSE COALESCE(sum(operational_cost),0::numeric) END AS total_operational_cost,
 COALESCE(sum(purchase_commitments),0::numeric) AS total_purchase_commitments,
 CASE WHEN bool_or(unresolved_work_order_count>0) THEN NULL::numeric ELSE COALESCE(sum(budget_available),0::numeric) END AS total_budget_available,
 CASE WHEN bool_or(unresolved_work_order_count>0) THEN NULL::bigint ELSE count(*) FILTER(WHERE financial_status='over_budget') END AS over_budget_centers,
 CASE WHEN bool_or(unresolved_work_order_count>0) THEN NULL::bigint ELSE count(*) FILTER(WHERE financial_status='warning') END AS warning_centers,
 max(GREATEST(last_actual_cost_date,last_purchase_order_date)) AS last_financial_activity,
 COALESCE(sum(unresolved_work_order_count),0)::bigint AS unresolved_work_order_count,
 count(*) FILTER(WHERE unresolved_work_order_count>0) AS unresolved_cost_centers
FROM intelligence.cost_center_financials GROUP BY organization_id;
-- Independent legacy values are immutable until explicit reconciliation is approved.
CREATE FUNCTION public.motil_guard_legacy_external_v1() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF TG_OP='INSERT' THEN IF coalesce(NEW.external_cost,0)<>0 THEN RAISE EXCEPTION 'LEGACY_EXTERNAL_PROVENANCE_REQUIRED' USING ERRCODE='55000'; END IF;
 ELSE IF NEW.external_cost IS DISTINCT FROM OLD.external_cost THEN RAISE EXCEPTION 'LEGACY_EXTERNAL_PROVENANCE_REQUIRED' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN NEW;
END;$fn$;
CREATE TRIGGER motil_guard_legacy_external_v1 BEFORE INSERT OR UPDATE OF external_cost ON public.maintenance_work_orders FOR EACH ROW EXECUTE FUNCTION public.motil_guard_legacy_external_v1();
-- Only the existing reviewed add RPC may mutate external service rows; no UPDATE/DELETE workflow exists in this release.
CREATE FUNCTION public.motil_guard_external_service_writer_v1() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF TG_OP<>'INSERT' OR current_user<>'motil_external_cost_writer' THEN RAISE EXCEPTION 'EXTERNAL_WRITER_REQUIRED' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END;$fn$;
CREATE TRIGGER motil_guard_external_truncate_v1 BEFORE TRUNCATE ON public.work_order_external_services FOR EACH STATEMENT EXECUTE FUNCTION public.motil_guard_external_service_writer_v1();
CREATE TRIGGER motil_guard_external_service_writer_v1 BEFORE INSERT OR UPDATE OR DELETE ON public.work_order_external_services FOR EACH ROW EXECUTE FUNCTION public.motil_guard_external_service_writer_v1();
-- Prevent service_role/direct writes; trigger also rejects inherited grants. TRUNCATE privilege is revoked.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.work_order_external_services FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE,CREATE ON SCHEMA public TO motil_external_cost_writer;
GRANT USAGE,SELECT ON SEQUENCE public.work_order_events_id_seq TO motil_external_cost_writer;
GRANT SELECT,INSERT ON public.work_order_external_services,public.work_order_events TO motil_external_cost_writer;
GRANT SELECT ON public.maintenance_work_orders,public.profiles,public.people,public.auth_profile_identity_links,public.role_matrix TO motil_external_cost_writer;
GRANT UPDATE(id) ON public.maintenance_work_orders,public.profiles,public.people TO motil_external_cost_writer;
GRANT EXECUTE ON FUNCTION public.motil_lock_execution_writer_v1(uuid,uuid),public.motil_assert_workshop_scope_preview_v1(uuid,uuid,uuid),public.current_application_user_id() TO motil_external_cost_writer;
-- Existing MB-11 function checks actor, parent lock, permissions, amount/status/date, and appends exact event.
-- PostgreSQL definer is narrow NOLOGIN/NOBYPASSRLS, not a table owner; policy qualification is a separate release gate.
ALTER FUNCTION public.motil_add_external_service_preview_v1(uuid,uuid,text,text,text,date,numeric,text,text) OWNER TO motil_external_cost_writer;
ALTER FUNCTION public.motil_add_external_service_preview_v1(uuid,uuid,text,text,text,date,numeric,text,text) SECURITY DEFINER;
REVOKE ALL ON FUNCTION public.motil_add_external_service_preview_v1(uuid,uuid,text,text,text,date,numeric,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.motil_add_external_service_preview_v1(uuid,uuid,text,text,text,date,numeric,text,text) TO service_role;
REVOKE CREATE ON SCHEMA public FROM motil_external_cost_writer;
-- Last step, only in this guarded fixture/candidate. No historic records are changed.
DROP TRIGGER trg_sync_work_order_external_cost ON public.work_order_external_services;
COMMIT;

