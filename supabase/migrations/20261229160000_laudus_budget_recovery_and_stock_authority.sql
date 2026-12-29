-- PR D (puntos 1 y 5): proteger presupuesto operativo Laudus del backfill historico,
-- habilitar recuperacion de dominios core degradados por frescura y dejar lista
-- la rama auditable motil_primary de stock SIN activar el corte (tabla nace vacia).

-- 1) Vista de presupuesto: conserva columnas, orden y tipos existentes y agrega
-- journal_calls_today al final para imponer un tope diario exacto al backfill.
-- Make Laudus API budget semantics honest while the usage ledger is still partial.
-- Calls made before exact tracking started cannot be reconstructed safely, so remaining
-- monthly headroom must stay unknown until tracking covers a full calendar month.

create or replace view public.laudus_api_budget_service_v1
with (security_invoker = true)
as
with monthly as (
  select
    s.organization_id,
    min(u.first_called_at) as exact_tracking_from,
    max(u.last_called_at) filter (
      where u.usage_date >= date_trunc('month', current_date)::date
    ) as last_call_at,
    coalesce(sum(u.request_count) filter (
      where u.usage_date >= date_trunc('month', current_date)::date
    ), 0)::integer as tracked_calls_this_month,
    coalesce(sum(u.login_count) filter (
      where u.usage_date >= date_trunc('month', current_date)::date
    ), 0)::integer as login_calls_this_month,
    coalesce(sum(u.error_count) filter (
      where u.usage_date >= date_trunc('month', current_date)::date
    ), 0)::integer as error_calls_this_month,
    coalesce(sum(coalesce((u.endpoint_counts->>'/accounting/journal/entries/list')::bigint, 0)) filter (
      where u.usage_date = current_date
    ), 0)::integer as journal_calls_today
  from integration.external_sources s
  left join integration.laudus_api_usage_daily u on u.source_id=s.id
  where s.source_key='laudus'
  group by s.organization_id
)
select
  organization_id,
  2000::integer as monthly_limit,
  tracked_calls_this_month,
  case
    when exact_tracking_from is not null
     and exact_tracking_from <= date_trunc('month', now())
      then greatest(2000 - tracked_calls_this_month, 0)::integer
    else null::integer
  end as tracked_remaining,
  exact_tracking_from,
  last_call_at,
  login_calls_this_month,
  error_calls_this_month,
  case
    when exact_tracking_from is null then 'pending_first_tracked_call'
    when exact_tracking_from > date_trunc('month', now()) then 'partial_month'
    else 'full_month'
  end::text as tracking_status,
  (
    exact_tracking_from is not null
    and exact_tracking_from <= date_trunc('month', now())
  ) as monthly_remaining_exact,
  journal_calls_today
from monthly;

comment on view public.laudus_api_budget_service_v1 is
'Laudus monthly API usage. tracked_remaining is NULL unless the ledger covers the full current calendar month; never infer exact monthly headroom from partial tracking.';

revoke all on public.laudus_api_budget_service_v1 from public, anon, authenticated;
grant select on public.laudus_api_budget_service_v1 to service_role;

revoke all on public.laudus_api_budget_service_v1 from public, anon, authenticated;
grant select on public.laudus_api_budget_service_v1 to service_role;

comment on view public.laudus_api_budget_service_v1 is
'Laudus monthly API usage. monthly_limit remains the verified configured ceiling (2000 until contract limit is confirmed). journal_calls_today exposes exact /accounting/journal/entries/list calls today to cap historical backfill without starving core sync.';

-- 2) Cortes de autoridad de stock: registro server-only y auditable.
-- Nace VACIA: mientras no exista una fila activa y vencida, la vista conserva
-- exactamente el comportamiento anterior (laudus_primary / review_*).
create table if not exists public.bodega_stock_authority_cutovers (
  organization_id uuid primary key,
  authority_mode text not null default 'laudus_primary'
    check (authority_mode in ('laudus_primary','motil_primary')),
  effective_from timestamptz,
  opening_balance_verified_at timestamptz,
  opening_balance_reference text,
  approved_by uuid,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bodega_stock_authority_cutovers_motil_requires_baseline check (
    authority_mode <> 'motil_primary'
    or (
      effective_from is not null
      and opening_balance_verified_at is not null
      and opening_balance_reference is not null
      and char_length(btrim(opening_balance_reference)) >= 8
      and approved_by is not null
    )
  )
);

create table if not exists public.bodega_stock_authority_cutover_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  previous_mode text,
  new_mode text,
  effective_from timestamptz,
  opening_balance_reference text,
  changed_by text not null default current_user,
  recorded_at timestamptz not null default now()
);

create or replace function public.motil_audit_bodega_stock_authority_cutover()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  insert into public.bodega_stock_authority_cutover_events(
    organization_id, action, previous_mode, new_mode, effective_from, opening_balance_reference
  ) values (
    coalesce(new.organization_id, old.organization_id),
    tg_op,
    old.authority_mode,
    new.authority_mode,
    coalesce(new.effective_from, old.effective_from),
    coalesce(new.opening_balance_reference, old.opening_balance_reference)
  );
  return coalesce(new, old);
end;
$$;

drop trigger if exists bodega_stock_authority_cutovers_audit on public.bodega_stock_authority_cutovers;
create trigger bodega_stock_authority_cutovers_audit
after insert or update or delete on public.bodega_stock_authority_cutovers
for each row execute function public.motil_audit_bodega_stock_authority_cutover();

alter table public.bodega_stock_authority_cutovers enable row level security;
alter table public.bodega_stock_authority_cutover_events enable row level security;

revoke all on public.bodega_stock_authority_cutovers from public, anon, authenticated;
revoke all on public.bodega_stock_authority_cutover_events from public, anon, authenticated;
grant select, insert, update, delete on public.bodega_stock_authority_cutovers to service_role;
grant select, insert on public.bodega_stock_authority_cutover_events to service_role;

drop policy if exists bodega_stock_authority_cutovers_service_role on public.bodega_stock_authority_cutovers;
create policy bodega_stock_authority_cutovers_service_role on public.bodega_stock_authority_cutovers
  for all to service_role using (true) with check (true);

drop policy if exists bodega_stock_authority_cutover_events_service_role on public.bodega_stock_authority_cutover_events;
create policy bodega_stock_authority_cutover_events_service_role on public.bodega_stock_authority_cutover_events
  for select to service_role using (true);

comment on table public.bodega_stock_authority_cutovers is
'Server-only stock authority cutover per organization. Empty by default. motil_primary requires verified opening balance timestamp/reference, cutover timestamp and approver. Insert/update is an explicit operational decision outside migrations.';

-- 3) Rama explicita motil_primary en la vista de autoridad.
-- Sin cortes activos, authority_state y authority_reason son identicos a la version previa.
create or replace view public.bodega_stock_source_authority_service_v1
with (security_invoker = true)
as
with orgs as (
  select organization_id
  from public.laudus_inventory_reconciliation_summary_service_v1
),
cutover_active as (
  select c.organization_id, c.effective_from
  from public.bodega_stock_authority_cutovers c
  where c.authority_mode = 'motil_primary'
    and c.effective_from <= now()
),
laudus as (
  select
    organization_id,
    max(latest_laudus_stock_sync) as latest_laudus_stock_sync,
    max(latest_laudus_stock_sync::date) as latest_laudus_stock_date
  from public.laudus_inventory_reconciliation_summary_service_v1
  group by organization_id
),
latest_email as (
  select
    m.organization_id,
    max(coalesce(m.source_cutoff_date, m.email_sent_at::date)) filter (
      where m.domain = 'warehouse'
        and m.download_state = 'downloaded'
    ) as latest_email_stock_cutoff
  from public.motil_email_source_manifest m
  group by m.organization_id
),
email_gate as (
  select
    e.organization_id,
    e.latest_email_stock_cutoff,
    count(m.*) filter (
      where m.domain = 'warehouse'
        and m.download_state = 'downloaded'
        and coalesce(m.source_cutoff_date, m.email_sent_at::date) = e.latest_email_stock_cutoff
        and coalesce(m.ingest_state, '') not in ('reconciled','promoted','completed')
    )::bigint as latest_email_pending_reconciliation
  from latest_email e
  left join public.motil_email_source_manifest m
    on m.organization_id = e.organization_id
  group by e.organization_id, e.latest_email_stock_cutoff
),
whatsapp_gate as (
  select
    l.organization_id,
    max(w.occurred_at) filter (
      where w.occurred_at > l.latest_laudus_stock_sync
        and (
          lower(coalesce(w.body,'')) ~ '(existencia[s]?|sin stock|stock disponible|stock actual)'
          or (
            lower(coalesce(w.body,'')) ~ '(petróleo|petroleo|diesel|bodega)'
            and lower(coalesce(w.body,'')) ~ '([0-9]+([\.,][0-9]+)?[[:space:]]*(l|lt|lts|litro|litros|kg|kilo|kilos|unidad|unidades))'
          )
        )
    ) as latest_whatsapp_stock_evidence,
    count(w.*) filter (
      where w.occurred_at > l.latest_laudus_stock_sync
        and (
          lower(coalesce(w.body,'')) ~ '(existencia[s]?|sin stock|stock disponible|stock actual)'
          or (
            lower(coalesce(w.body,'')) ~ '(petróleo|petroleo|diesel|bodega)'
            and lower(coalesce(w.body,'')) ~ '([0-9]+([\.,][0-9]+)?[[:space:]]*(l|lt|lts|litro|litros|kg|kilo|kilos|unidad|unidades))'
          )
        )
    )::bigint as whatsapp_stock_evidence_since_laudus
  from laudus l
  left join public.motil_whatsapp_messages w
    on w.organization_id = l.organization_id
  group by l.organization_id
)
select
  o.organization_id,
  l.latest_laudus_stock_sync,
  l.latest_laudus_stock_date,
  e.latest_email_stock_cutoff,
  coalesce(e.latest_email_pending_reconciliation, 0)::bigint as latest_email_pending_reconciliation,
  w.latest_whatsapp_stock_evidence,
  coalesce(w.whatsapp_stock_evidence_since_laudus, 0)::bigint as whatsapp_stock_evidence_since_laudus,
  case
    when c.organization_id is not null then 'motil_primary'
    when l.latest_laudus_stock_sync is null then 'review_laudus_unavailable'
    when now() - l.latest_laudus_stock_sync > interval '8 hours' then 'review_laudus_stale'
    when coalesce(e.latest_email_pending_reconciliation, 0) > 0
      and e.latest_email_stock_cutoff is not null
      and e.latest_email_stock_cutoff >= l.latest_laudus_stock_date
      then 'review_official_email'
    when coalesce(w.whatsapp_stock_evidence_since_laudus, 0) > 0
      then 'review_whatsapp_evidence'
    else 'laudus_primary'
  end as authority_state,
  case
    when c.organization_id is not null then 'MOTIL es la fuente primaria de stock por corte verificado con saldo de apertura; Laudus actúa solo como contraste externo.'
    when l.latest_laudus_stock_sync is null then 'Sin snapshot Laudus disponible.'
    when now() - l.latest_laudus_stock_sync > interval '8 hours' then 'Laudus requiere refresco antes de usarlo como fuente primaria.'
    when coalesce(e.latest_email_pending_reconciliation, 0) > 0
      and e.latest_email_stock_cutoff is not null
      and e.latest_email_stock_cutoff >= l.latest_laudus_stock_date
      then 'Existe evidencia oficial de Bodega por correo pendiente de conciliación contra Laudus.'
    when coalesce(w.whatsapp_stock_evidence_since_laudus, 0) > 0
      then 'Existe evidencia operacional WhatsApp posterior al último stock Laudus.'
    else 'Laudus es la fuente primaria de stock; las demás fuentes actúan como contraste.'
  end as authority_reason
from orgs o
left join laudus l on l.organization_id = o.organization_id
left join email_gate e on e.organization_id = o.organization_id
left join whatsapp_gate w on w.organization_id = o.organization_id
left join cutover_active c on c.organization_id = o.organization_id;

revoke all on public.bodega_stock_source_authority_service_v1 from public, anon, authenticated;
grant select on public.bodega_stock_source_authority_service_v1 to service_role;

comment on view public.bodega_stock_source_authority_service_v1 is
  'Server-only Bodega stock source authority gate. Explicit motil_primary branch applies only for a verified cutover row whose effective_from has arrived; otherwise legacy laudus_primary/review_* rules apply unchanged. Mineral/production stock is excluded from this authority domain.';
