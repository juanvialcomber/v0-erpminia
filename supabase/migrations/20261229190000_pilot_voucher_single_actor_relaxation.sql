-- Temporary pilot simplification during parallel-run testing (requested 29-dic-2026):
-- allow an actor with can_approve / can_deliver to approve and deliver a voucher they
-- requested themselves (e.g. Esteban testing end-to-end alone). Keeps all capability
-- flags, QR, stock sufficiency and MOTIL book consistency checks intact. Reversible
-- later by restoring the removed `or v.requested_by=p_actor` condition. Touches no balances.

do $migration$
declare
  d text;
  a1 text := $a$if p_action in ('approve','reject') and (not a.can_approve or v.requested_by=p_actor) then$a$;
  b1 text := $a$if p_action in ('approve','reject') and not a.can_approve then$a$;
  a2 text := $c$if p_action='deliver' and (not a.can_deliver or v.requested_by=p_actor) then$c$;
  b2 text := $c$if p_action='deliver' and not a.can_deliver then$c$;
  patched text;
begin
  select pg_get_functiondef('public.warehouse_voucher_command_v1(uuid,uuid,text,jsonb)'::regprocedure) into d;
  if position('or v.requested_by=p_actor' in d)=0 then
    return; -- already relaxed (idempotent)
  end if;
  if position(a1 in d)=0 or position(a2 in d)=0
     or length(d)-length(replace(d,a1,''))<>length(a1)
     or length(d)-length(replace(d,a2,''))<>length(a2) then
    raise exception 'unexpected voucher actor gate; review migration before applying';
  end if;
  patched := replace(replace(d, a1, b1), a2, b2);
  if position('not a.can_approve then' in patched)=0
     or position('not a.can_deliver then' in patched)=0
     or position('insufficient_available' in patched)=0
     or position('stock_reconciliation_ack_required' in patched)=0 then
    raise exception 'voucher actor gate relaxation validation failed';
  end if;
  execute patched;
end;
$migration$;

notify pgrst, 'reload schema';
