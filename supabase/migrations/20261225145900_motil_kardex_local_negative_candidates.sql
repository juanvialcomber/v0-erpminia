-- Add current raw negative positions even if the consolidated stock is positive.
-- Preserve prior recovery candidates and service-role access. No inventory writes.
create or replace view public.laudus_kardex_recovery_candidates_service_v1
with (security_invoker = true)
as
with current_cut as (
  select organization_id, max(source_date_to) as cut
  from integration.laudus_product_stock
  group by organization_id
), local_negatives as (
  select s.organization_id,s.product_external_id,p.sku,
         90 + least(9, max(abs(s.stock)))::int as priority_score,
         'warehouse_negative_position'::text as reason,
         max(s.synced_at) as synced_at
  from integration.laudus_product_stock s
  join current_cut c on c.organization_id=s.organization_id
    and c.cut=s.source_date_to
  join integration.laudus_products p
    on p.organization_id=s.organization_id
   and p.external_id=s.product_external_id
   and p.canonical_product_id is not null
   and p.inventory_eligibility='eligible'
   and p.reconciliation_status='matched'
  where s.stock < 0
    and s.stock > '-Infinity'::numeric
    and nullif(btrim(s.warehouse_external_id),'') is not null
  group by s.organization_id,s.product_external_id,p.sku
), candidates as (
  select n.organization_id,n.product_external_id,n.sku,
         100 + least(100,abs(coalesce(n.total_laudus_stock,0)))::int as priority_score,
         'global_negative_stock'::text as reason,n.synced_at
  from public.laudus_negative_stock_positions_service_v1 n
  union all
  select organization_id,product_external_id,sku,priority_score,reason,synced_at
  from local_negatives
  union all
  select d.organization_id,p.external_id,p.sku,50,
         'warehouse_transfer_imbalance'::text,
         greatest(coalesce(p.synced_at,d.updated_at),d.updated_at)
  from public.data_reconciliation_reviews d
  join integration.laudus_products p on p.organization_id=d.organization_id
    and upper(p.sku)=upper(split_part(d.issue_key,':',2))
  where d.status='open' and d.issue_type='warehouse_transfer_imbalance_global_positive'
), ranked as (
  select c.*,row_number() over (
    partition by c.organization_id,c.product_external_id
    order by c.priority_score desc,c.synced_at desc nulls last,c.reason,c.sku
  ) as rn
  from candidates c
)
select organization_id,product_external_id,sku,priority_score,reason,synced_at
from ranked where rn=1;

revoke all on public.laudus_kardex_recovery_candidates_service_v1 from public,anon,authenticated;
grant select on public.laudus_kardex_recovery_candidates_service_v1 to service_role;
