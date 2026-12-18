-- Expose only resolved document identifiers to the trusted application server.
-- The underlying integration view and its raw trace table remain private.
create view public.motil_laudus_order_trace_service_v1
with (security_invoker = false)
as
select organization_id, invoice_external_id, origin_step, purchase_order_external_id,
       waybill_external_id, waybill_number, resolution_status
from integration.laudus_purchase_invoice_trace_resolution_v1;

revoke all on public.motil_laudus_order_trace_service_v1 from public, anon, authenticated;
grant select on public.motil_laudus_order_trace_service_v1 to service_role;

comment on view public.motil_laudus_order_trace_service_v1 is
  'Server-only Laudus trace projection. The application must require Finance access and scope reads to its verified organization. A guide is not a MOTIL receipt.';
