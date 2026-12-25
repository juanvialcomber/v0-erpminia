-- Dynamic first count batch from existing Central 002 evidence.
-- This is a service-only review projection; no stock or count is created.
create or replace view public.bodega_central_opening_priority_service_v1
with (security_invoker = true)
as
  select v.organization_id,v.warehouse_id,v.canonical_product_id,v.sku,v.description,
         v.unit_of_measure,v.source_quantity,v.source_cutoff,v.source_synced_at,
         lower(btrim(p.family)) as family,p.minimum_stock as catalog_minimum
  from public.bodega_central_stock_canonicalization_preview_v1 v
  join canonical.products p on p.organization_id=v.organization_id and p.id=v.canonical_product_id
  where v.canonicalization_state in ('candidate_assign_zero_row','candidate_create_opening_row')
    -- The canonicalization state already enforces identity, current source,
    -- source authority and absence of negative/fractional positions.
    and v.source_quantity>0 and p.minimum_stock>0
    and v.source_quantity<p.minimum_stock and p.minimum_stock<'Infinity'::numeric
    and nullif(lower(btrim(v.unit_of_measure)),'')=nullif(lower(btrim(p.unit)),'')
    and lower(btrim(p.family)) in ('epp','repuesto','sondaje','filtro');

-- Keep the small evidence projection separate so the large ERP snapshot is
-- never joined repeatedly to the count workflow. No raw evidence URLs leave it.
create or replace view public.bodega_central_opening_receipts_service_v1
with (security_invoker = true)
as
with ranked as (
  select q.organization_id,q.warehouse_id,q.canonical_product_id,q.counted_quantity,q.counted_at,q.decision,
    nullif(btrim(q.evidence_reference),'') is not null as has_reference,
    nullif(btrim(q.evidence_storage_path),'') is not null as has_photo,
    count(*) over(partition by q.organization_id,q.warehouse_id,q.canonical_product_id,q.counted_at) as same_timestamp,
    row_number() over(partition by q.organization_id,q.warehouse_id,q.canonical_product_id order by q.counted_at desc nulls last,q.id desc) as rn
  from public.bodega_motil_stock_count_queue_v1 q
)
select organization_id,warehouse_id,canonical_product_id,counted_quantity,counted_at,decision,has_reference,has_photo,same_timestamp
from ranked where rn=1;

revoke all on public.bodega_central_opening_priority_service_v1,public.bodega_central_opening_receipts_service_v1 from public,anon,authenticated;
grant select on public.bodega_central_opening_priority_service_v1,public.bodega_central_opening_receipts_service_v1 to service_role;
