-- Explicitly seeded, immutable-source review queue; no inventory movement or promotion.
create table public.bodega_transfer_document_review_stage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  intake_item_id uuid not null references public.document_intake_items(id),
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  parser_version text not null default 'transfer-review-v1',
  status text not null default 'pending' check (status in ('pending','processing','classified','review_required','failed')),
  attempts integer not null default 0 check (attempts between 0 and 2),
  lease_token uuid,
  lease_until timestamptz,
  processed_at timestamptz,
  original_name text not null,
  sheet_count integer check (sheet_count >= 0),
  candidate_count integer check (candidate_count >= 0),
  review_count integer check (review_count >= 0 and review_count <= candidate_count),
  rows jsonb not null default '[]'::jsonb check (jsonb_typeof(rows)='array'),
  warnings jsonb not null default '[]'::jsonb check (jsonb_typeof(warnings)='array'),
  error_code text,
  created_at timestamptz not null default now(),
  unique(organization_id,intake_item_id,source_sha256,parser_version),
  check ((status='processing' and lease_token is not null and lease_until is not null) or (status<>'processing' and lease_token is null and lease_until is null))
);
create index bodega_transfer_review_stage_claim_idx on public.bodega_transfer_document_review_stage(status,lease_until,created_at,id) where status in ('pending','processing');
create index bodega_transfer_review_stage_org_idx on public.bodega_transfer_document_review_stage(organization_id,status,created_at,id);
alter table public.bodega_transfer_document_review_stage enable row level security;
revoke all on public.bodega_transfer_document_review_stage from public, anon, authenticated, service_role;
grant select,insert,update on public.bodega_transfer_document_review_stage to service_role;

-- Exact normalized catalog identity, not an inferred identity or stock.
create view public.bodega_transfer_review_catalog_service_v1 with (security_invoker=true) as
select organization_id,id,upper(trim(product_code)) as normalized_sku,product_code,unit
from canonical.products where is_active and validation_status='valid';
revoke all on public.bodega_transfer_review_catalog_service_v1 from public,anon,authenticated,service_role;
grant select on public.bodega_transfer_review_catalog_service_v1 to service_role;
