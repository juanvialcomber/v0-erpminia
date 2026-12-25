-- Additive, private structural metadata; no change to old receipts, stock or intake originals.
alter table public.bodega_transfer_document_review_stage
  add column format_profile jsonb check (
    format_profile is null or (
      jsonb_typeof(format_profile)='object'
      and format_profile->>'version'='transfer-format-v1'
      and jsonb_typeof(format_profile->'sheets')='array'
      and octet_length(format_profile::text)<=262144
    )
  );
