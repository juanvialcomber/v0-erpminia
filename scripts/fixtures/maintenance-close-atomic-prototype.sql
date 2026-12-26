-- MB-08 disposable PostgreSQL prototype only. Never a production migration.
CREATE SCHEMA mb08_atomic;
CREATE TABLE mb08_atomic.orders (
  id integer PRIMARY KEY, tenant integer NOT NULL, assigned_actor integer NOT NULL,
  delegated_actor integer, delegated_until timestamptz, delegated_revoked boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'in_progress', timer_state text NOT NULL DEFAULT 'stopped',
  actual_hours numeric NOT NULL DEFAULT 1, work_type text NOT NULL DEFAULT 'corrective',
  scheduled boolean NOT NULL DEFAULT false, root_cause text, preventive_actions text,
  has_photo boolean NOT NULL DEFAULT true, evidence_rev integer NOT NULL DEFAULT 1,
  declaration_rev integer, declared_actor integer, declared_used boolean, declared_count integer,
  usage_count integer NOT NULL DEFAULT 0, waste_count integer NOT NULL DEFAULT 0,
  pending_cost boolean NOT NULL DEFAULT false, missing_plan boolean NOT NULL DEFAULT false
);
CREATE TABLE mb08_atomic.receipts (
  order_id integer PRIMARY KEY REFERENCES mb08_atomic.orders(id),
  actor integer NOT NULL, measured_hours numeric NOT NULL, evidence_rev integer NOT NULL
);
CREATE FUNCTION mb08_atomic.close_order(p_id integer,p_tenant integer,p_actor integer,p_hours numeric)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE w mb08_atomic.orders%ROWTYPE; delegated boolean; preventive_optional boolean;
BEGIN
  SELECT * INTO w FROM mb08_atomic.orders WHERE id=p_id AND tenant=p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_SCOPE_DENIED'; END IF;
  IF w.status<>'in_progress' THEN RAISE EXCEPTION 'ORDER_NOT_IN_PROGRESS'; END IF;
  delegated := w.delegated_actor=p_actor AND NOT w.delegated_revoked AND w.delegated_until>clock_timestamp();
  IF p_actor<>w.assigned_actor AND delegated IS DISTINCT FROM true THEN RAISE EXCEPTION 'ACTOR_SCOPE_DENIED'; END IF;
  IF w.timer_state<>'stopped' THEN RAISE EXCEPTION 'TIMER_NOT_STOPPED'; END IF;
  IF p_hours IS NULL OR p_hours<=0 OR (p_actor<>w.assigned_actor AND p_hours<>w.actual_hours) THEN RAISE EXCEPTION 'MEASURED_HOURS_REQUIRED'; END IF;
  IF NOT w.has_photo THEN RAISE EXCEPTION 'PHOTO_REQUIRED'; END IF;
  IF w.pending_cost OR w.missing_plan THEN RAISE EXCEPTION 'PLAN_OR_COST_PENDING'; END IF;
  preventive_optional := lower(w.work_type) IN ('preventive','preventivo') AND w.scheduled;
  IF lower(w.work_type)<>'general' AND NOT preventive_optional
     AND (coalesce(trim(w.root_cause),'')='' OR coalesce(trim(w.preventive_actions),'')='') THEN RAISE EXCEPTION 'CAUSE_ACTION_REQUIRED'; END IF;
  IF NOT (preventive_optional AND p_actor=w.assigned_actor AND w.usage_count=0 AND w.waste_count=0 AND w.declaration_rev IS NULL) THEN
    IF w.declaration_rev IS DISTINCT FROM w.evidence_rev OR w.declared_actor IS DISTINCT FROM p_actor
       OR w.declared_used IS NULL OR w.declared_count IS DISTINCT FROM w.usage_count
       OR (w.usage_count>0 AND w.declared_used IS DISTINCT FROM true) THEN RAISE EXCEPTION 'STALE_FLUID_DECLARATION'; END IF;
  END IF;
  UPDATE mb08_atomic.orders SET actual_hours=p_hours,status='completed' WHERE id=w.id;
  INSERT INTO mb08_atomic.receipts(order_id,actor,measured_hours,evidence_rev) VALUES(w.id,p_actor,p_hours,w.evidence_rev);
  RETURN w.id;
END;$f$;
CREATE FUNCTION mb08_atomic.change_evidence(p_id integer,p_tenant integer,p_change text)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE w mb08_atomic.orders%ROWTYPE;
BEGIN
  SELECT * INTO w FROM mb08_atomic.orders WHERE id=p_id AND tenant=p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_SCOPE_DENIED'; END IF;
  IF w.status<>'in_progress' THEN RAISE EXCEPTION 'ORDER_NOT_IN_PROGRESS'; END IF;
  IF p_change='usage' THEN UPDATE mb08_atomic.orders SET usage_count=usage_count+1,evidence_rev=evidence_rev+1 WHERE id=w.id;
  ELSIF p_change='waste' THEN UPDATE mb08_atomic.orders SET waste_count=waste_count+1,evidence_rev=evidence_rev+1 WHERE id=w.id;
  ELSIF p_change='remove_photo' THEN UPDATE mb08_atomic.orders SET has_photo=false,evidence_rev=evidence_rev+1 WHERE id=w.id;
  ELSIF p_change='restart_timer' THEN UPDATE mb08_atomic.orders SET timer_state='running' WHERE id=w.id;
  ELSIF p_change='revoke_delegate' THEN UPDATE mb08_atomic.orders SET delegated_revoked=true WHERE id=w.id;
  ELSIF p_change='change_assignee' THEN UPDATE mb08_atomic.orders SET assigned_actor=99 WHERE id=w.id;
  ELSE RAISE EXCEPTION 'UNKNOWN_FIXTURE_CHANGE'; END IF;
  RETURN w.id;
END;$f$;
