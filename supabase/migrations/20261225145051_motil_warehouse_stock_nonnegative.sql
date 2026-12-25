-- Authoritative MOTIL stock cannot become negative, including through future
-- write paths that bypass an individual application check. Laudus imported
-- observations live separately and may be negative for reconciliation.
-- No rows are changed; a pre-existing violation causes validation to fail.
alter table public.warehouse_stock
  add constraint warehouse_stock_nonnegative_balances
  check (
    quantity_on_hand is not null
    and quantity_reserved is not null
    and quantity_on_hand >= 0
    and quantity_on_hand < 'Infinity'::numeric
    and quantity_reserved >= 0
    and quantity_reserved < 'Infinity'::numeric
    and quantity_reserved <= quantity_on_hand
  ) not valid;

alter table public.warehouse_stock
  validate constraint warehouse_stock_nonnegative_balances;
