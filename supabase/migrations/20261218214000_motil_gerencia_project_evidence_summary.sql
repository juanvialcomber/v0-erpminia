begin;

-- Deliberately empty. A separate approved action must enable the aggregate for
-- one active profile in one organization. No grants to a person in this migration.
create table public.motil_gerencia_project_evidence_grants_v1 (
  organization_id uuid not null references public.organizations(id),
  profile_id uuid not null references public.profiles(id),
  approved_at timestamptz not null default current_timestamp,
  expires_at timestamptz,
  primary key (organization_id,profile_id),
  check (expires_at is null or expires_at > approved_at)
);
alter table public.motil_gerencia_project_evidence_grants_v1 enable row level security;
revoke all on public.motil_gerencia_project_evidence_grants_v1 from public,anon,authenticated,service_role;
grant select on public.motil_gerencia_project_evidence_grants_v1 to service_role;

create index motil_project_progress_latest_evidence_idx on public.project_control_progress
  (organization_id,project_id,observed_on desc,recorded_at desc,id desc);

create function public.motil_gerencia_project_evidence_summary_v1(p_org uuid,p_actor uuid)
returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
declare
  checked_at constant timestamptz := current_timestamp;
  cut_day constant date := (checked_at at time zone 'America/Santiago')::date;
  test_marker constant text := $tag$(^|[[:space:]])(uat|mock|demo|qa)([[:space:]:_–—-]|$)|(^|[[:space:]])test[:_-]|\[(uat|mock|demo|qa|test)\]|\((uat|mock|demo|qa|test)\)$tag$;
  result jsonb;
begin
  if not exists (
    select 1 from public.motil_gerencia_project_evidence_grants_v1 g
    join public.profiles p on p.id=g.profile_id and p.organization_id=g.organization_id
    join public.cargos c on c.id=p.cargo_id
    where g.organization_id=p_org and g.profile_id=p_actor
      and g.approved_at<=checked_at and (g.expires_at is null or g.expires_at>checked_at)
      and p.status='active'
      and regexp_replace(btrim(lower(translate(c.name,'ÁÉÍÓÚÜáéíóúü','AEIOUUaeiouu'))),
        '[[:space:]]+',' ','g') in ('gerente general','gerenta general','gerencia general')
  ) then
    raise exception 'Project evidence summary is not enabled for this profile' using errcode='42501';
  end if;

  with states as (
    select case
      when g.id is null then 'missing'
      when nullif(btrim(g.source_reference),'') is null then 'review'
      when d.id is not null and d.sha256 is not null and g.source_sha256 ~ '^[a-f0-9]{64}$'
        and d.sha256=g.source_sha256 and coalesce(d.original_name,'') !~* test_marker
        then 'documented'
      when g.source_document_id is null and g.source_sha256 is null then 'reference'
      else 'review'
    end as state
    from public.engineering_project_intake_v1 p
    left join lateral (
      select h.id,h.source_reference,h.source_document_id,h.source_sha256
      from public.project_control_progress h
      where h.organization_id=p_org and h.project_id=p.id and h.observed_on<=cut_day
        and coalesce(h.source_reference,'') !~* test_marker
      order by h.observed_on desc,h.recorded_at desc,h.id desc
      limit 1
    ) g on true
    left join public.document_intake_items d on d.id=g.source_document_id and d.organization_id=p_org
      and d.area='ingenieria' and d.storage_bucket='document-intake' and d.status in ('classified','linked')
    where p.organization_id=p_org and p.project_name !~* test_marker
  )
  select jsonb_build_object(
    'source','motil_project_evidence_coverage',
    'cut',cut_day,'generatedAt',checked_at,'total',count(*),
    'counts',jsonb_build_object(
      'documented',count(*) filter(where state='documented'),
      'reference',count(*) filter(where state='reference'),
      'review',count(*) filter(where state='review'),
      'missing',count(*) filter(where state='missing')
    )
  ) into result from states;
  return result;
end;
$$;

revoke all on function public.motil_gerencia_project_evidence_summary_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.motil_gerencia_project_evidence_summary_v1(uuid,uuid) to service_role;
comment on function public.motil_gerencia_project_evidence_summary_v1(uuid,uuid) is
  'Read-only current Chile cut of evidence coverage. Four counts only; requires an explicit active manager profile grant. No project, document, financial or progress values leave the database.';

commit;
