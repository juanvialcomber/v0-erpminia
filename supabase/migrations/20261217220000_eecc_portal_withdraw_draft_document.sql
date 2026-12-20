-- Additive. Retire a single unreviewed, external draft file and keep its
-- original object in the existing immutable version ledger.
create function public.eecc_portal_withdraw_draft_document(
  p_organization_id uuid, p_eecc_id uuid, p_revision uuid, p_rut text,
  p_folder_id uuid, p_slot_index integer, p_expected_path text
) returns boolean
language plpgsql
set search_path = ''
as $$
begin
  -- Revalidate the live company grant so a revoked or relinked session cannot write.
  perform 1 from public.eecc_portal_accounts a
  join public.eecc e on e.id = a.eecc_id
  where a.enabled and a.eecc_id = p_eecc_id and a.revision = p_revision
    and a.rut = p_rut and a.folder_id = p_folder_id
    and e.organization_id = p_organization_id and e.is_active
    and regexp_replace(upper(coalesce(e.rut, '')), '[^0-9K]', '', 'g') = p_rut
  for share of a, e;
  if not found then return false; end if;

  -- Serialize with submission's ordinary UPDATE of the same folder.
  perform 1 from public.carpetas_arranque f
  where f.id = p_folder_id and f.organization_id = p_organization_id
    and f.status = 'pendiente' and f.submitted_at is null
    and f.compliance_period = date_trunc('month', timezone('America/Santiago', current_timestamp))::date
    and regexp_replace(upper(coalesce(f.empresa_rut, '')), '[^0-9K]', '', 'g') = p_rut
  for update;
  if not found then return false; end if;

  -- Match the specific displayed version. Do not touch internal uploads,
  -- historical review evidence, or the required document slot itself.
  update public.carpeta_documentos d
  set file_name = null, file_path = null, file_size_bytes = null,
      uploaded_by = null, uploaded_at = null, updated_at = now()
  where d.carpeta_id = p_folder_id and d.slot_index = p_slot_index
    and d.file_name is not null and d.file_path = p_expected_path
    and d.uploaded_by is null
    and d.l1_status is null and d.l1_reviewed_at is null and d.l1_reviewed_by is null
    and d.l2_status is null and d.l2_reviewed_at is null and d.l2_reviewed_by is null;
  return found;
end;
$$;

revoke all on function public.eecc_portal_withdraw_draft_document(uuid, uuid, uuid, text, uuid, integer, text)
from public, anon, authenticated;
grant execute on function public.eecc_portal_withdraw_draft_document(uuid, uuid, uuid, text, uuid, integer, text)
to service_role;

-- Recheck at the database transition, after the folder lock. Both existing
-- submit routes can otherwise read a file before a concurrent withdrawal.
create function public.eecc_portal_require_file_on_submit()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.status = 'pendiente' and new.status = 'en_revision_l1'
    and exists (select 1 from public.eecc_portal_accounts a where a.folder_id = new.id and a.enabled)
    and not exists (
      select 1 from public.carpeta_documentos d
      where d.carpeta_id = new.id and d.file_name is not null and d.file_name <> ''
    ) then
      raise exception 'EECC_DRAFT_NO_DOCUMENT' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.eecc_portal_require_file_on_submit() from public, anon, authenticated;
grant execute on function public.eecc_portal_require_file_on_submit() to service_role;

create trigger eecc_portal_require_file_on_submit
before update of status on public.carpetas_arranque
for each row when (old.status is distinct from new.status)
execute function public.eecc_portal_require_file_on_submit();
