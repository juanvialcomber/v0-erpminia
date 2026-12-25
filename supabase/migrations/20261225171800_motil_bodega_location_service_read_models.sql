-- Project only the evidence used by the authenticated Bodega backend.
-- PostgREST need not expose the private integration schema.
create view public.motil_bodega_stock_positions_service_v1
with (security_invoker = true) as
select organization_id, product_external_id, warehouse_external_id, lot, stock, source_date_to
from integration.laudus_product_stock;

create view public.motil_bodega_product_identity_service_v1
with (security_invoker = true) as
select organization_id, external_id, canonical_product_id, sku, description, unit_of_measure, inventory_eligibility, reconciliation_status
from integration.laudus_products;

create view public.motil_bodega_kardex_service_v1
with (security_invoker = true) as
select id, organization_id, product_external_id, movement_external_id, movement_date, movement_type, description, quantity, resulting_stock, synced_at,
       source_payload->>'warehouseId' as warehouse_code
from integration.laudus_product_kardex;

revoke all on public.motil_bodega_stock_positions_service_v1, public.motil_bodega_product_identity_service_v1, public.motil_bodega_kardex_service_v1 from public, anon, authenticated, service_role;
grant select on public.motil_bodega_stock_positions_service_v1, public.motil_bodega_product_identity_service_v1, public.motil_bodega_kardex_service_v1 to service_role;
