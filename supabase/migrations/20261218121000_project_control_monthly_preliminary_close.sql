-- Project/month/revision snapshots. Official closing authority is deliberately NOT defined.
-- Requires the budget workspace migration; no financial amounts or closure decisions are seeded.
alter table public.project_control_monthly_closes
 add column project_id uuid references public.engineering_project_intake_v1(id),
 add column base_close_id uuid,
 add column edit_token uuid not null default gen_random_uuid(),
 add column finance_input jsonb,
 add column progress_id uuid references public.project_control_progress(id),
 add column snapshot jsonb,
 add column snapshot_digest text,
 add column submitted_at timestamptz,
 add column submitted_by uuid references public.profiles(id),
 add column preliminary_at timestamptz,
 add foreign key(organization_id,base_close_id) references public.project_control_monthly_closes(organization_id,id),
 drop constraint project_control_monthly_close_organization_id_period_start__key,
 drop constraint project_control_monthly_closes_status_check,
 add constraint project_control_monthly_closes_status_check check(status in ('draft','review','returned','preliminary','closed')),
 add constraint project_control_monthly_official_block check(project_id is null or status<>'closed'),
 add constraint project_control_monthly_snapshot_state check(project_id is null or
   ((status='draft' and snapshot is null and snapshot_digest is null and submitted_at is null and submitted_by is null)
   or (status in ('review','returned','preliminary') and snapshot is not null and snapshot_digest is not null and snapshot_digest ~ '^[a-f0-9]{32}$' and submitted_at is not null and submitted_by is not null))),
 add constraint project_control_monthly_preliminary_state check(project_id is null or (status='preliminary')=(preliminary_at is not null));

create unique index project_control_monthly_legacy_version on public.project_control_monthly_closes(organization_id,period_start,revision) where project_id is null;
create unique index project_control_monthly_project_version on public.project_control_monthly_closes(organization_id,project_id,period_start,revision) where project_id is not null;
create unique index project_control_monthly_project_active on public.project_control_monthly_closes(organization_id,project_id,period_start) where project_id is not null and status in ('draft','review');
create index project_control_monthly_project_lookup on public.project_control_monthly_closes(organization_id,period_start,project_id,revision desc);

alter table public.project_control_progress add column source_document_id uuid references public.document_intake_items(id),
 add column source_sha256 text check(source_sha256 ~ '^[a-f0-9]{64}$');
alter table public.project_control_close_reviews add column source_document_id uuid references public.document_intake_items(id),
 add column source_sha256 text check(source_sha256 ~ '^[a-f0-9]{64}$'),
 add column snapshot_digest text check(snapshot_digest ~ '^[a-f0-9]{32}$');
create index project_control_close_review_lookup on public.project_control_close_reviews(organization_id,close_id,area);
create table public.project_control_monthly_events (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null, close_id uuid not null,
 actor_id uuid not null references public.profiles(id),
 event_type text not null check(event_type in ('draft_created','finance_saved','progress_saved','submitted','review_recorded','preliminary_ready')),
 event_data jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
 foreign key(organization_id,close_id) references public.project_control_monthly_closes(organization_id,id)
);
create index project_control_monthly_event_lookup on public.project_control_monthly_events(organization_id,close_id,created_at desc);
alter table public.project_control_monthly_events enable row level security;
revoke all on public.project_control_monthly_events from public,anon,authenticated,service_role;
grant select on public.project_control_monthly_events to service_role;
revoke insert,update,delete,truncate on public.project_control_monthly_closes,public.project_control_close_reviews,public.project_control_progress from service_role;
grant select on public.project_control_monthly_closes,public.project_control_close_reviews,public.project_control_progress to service_role;

-- Database clock; kept internal (allows deterministic tests in disposable PostgreSQL only).
create function public.project_control_monthly_clock_v1() returns timestamptz
language sql stable set search_path='' as $$ select now() $$;

create function public.project_control_monthly_access_v1(p_org uuid,p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor_area text; writable boolean;
begin
 select case c.name when 'JEFE INGENIERIA Y PROYECTOS' then 'engineering' when 'Responsable de Legal' then 'legal' when 'Gerente de Finanzas' then 'finance' end,
 bool_or(m.access_level='ED') into actor_area,writable
 from public.profiles p join public.cargos c on c.id=p.cargo_id
 join public.role_matrix m on m.cargo_id=c.id and m.access_level in ('ED','LEC') and m.module_key=case c.name
   when 'JEFE INGENIERIA Y PROYECTOS' then 'prod_topografia'
   when 'Responsable de Legal' then 'legal_contratos' when 'Gerente de Finanzas' then 'fin_finanzas' end
 where p.id=p_actor and p.organization_id=p_org and p.status='active' group by c.name;
 if actor_area is null then raise exception 'Access denied' using errcode='42501'; end if;
 return jsonb_build_object('area',actor_area,'can_edit',coalesce(writable,false));
end $$;

create function public.project_control_monthly_documents_v1(p_org uuid,p_area text)
returns table(id uuid,original_name text,sha256 text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
 select d.id,d.original_name,d.sha256,d.created_at from public.document_intake_items d
 where d.organization_id=p_org and d.storage_bucket='document-intake'
 and d.area=case p_area when 'finance' then 'finanzas' when 'engineering' then 'ingenieria' when 'legal' then 'legal-contratos' end
 and d.status in ('classified','linked') and d.sha256 ~ '^[a-f0-9]{64}$' and d.file_size_bytes between 1 and 20971520
 and exists(select 1 from storage.objects o where o.bucket_id=d.storage_bucket and o.name=d.storage_path)
$$;

create function public.project_control_monthly_doc_valid_v1(p_org uuid,p_area text,p_doc uuid,p_hash text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.project_control_monthly_documents_v1(p_org,p_area) d where d.id=p_doc and d.sha256=p_hash)
$$;

-- Snapshot uses the highest externally authorized version effective by month end.
-- Reported evidence at a cost center is not attributed to a project by the allocation alone.
create function public.project_control_monthly_snapshot_v1(p_org uuid,p_project uuid,p_period date,p_close uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 with bounds as (
   select (p_period+interval '1 month')::date next_period,
   (p_period::timestamp at time zone 'America/Santiago') start_at,
   ((p_period+interval '1 month')::timestamp at time zone 'America/Santiago') end_at
 ), selected_budget as (
   select b.id,b.version,b.approval_authority,b.approval_decision_date,b.approved_at,b.source_document_id,
      b.approval_document_id,b.source_file_name,b.source_sha256,b.approval_evidence_sha256,b.approval_reference
   from public.project_control_budget_versions b cross join bounds t
   where b.organization_id=p_org and b.fiscal_year=extract(year from p_period)::int
   and b.status in ('approved','superseded') and b.approval_authority in ('gerencia','directorio')
   and b.approval_decision_date<t.next_period and b.approved_at<=public.project_control_monthly_clock_v1()
   and b.source_document_id is not null and b.approval_document_id is not null
   and b.source_sha256 is not null and b.approval_evidence_sha256 is not null
   order by b.version desc limit 1
 ), allocations as (
   select l.id line_id,c.cost_center_code,c.name,a.allocated_clp::text amount_clp,a.source_reference,
     (select count(*) from public.project_control_allocations x where x.organization_id=p_org and x.budget_line_id=l.id and x.project_id<>p_project and x.allocated_clp>0) other_projects
   from selected_budget b join public.project_control_budget_lines l on l.budget_version_id=b.id and l.organization_id=p_org
   join public.project_control_allocations a on a.budget_line_id=l.id and a.organization_id=p_org and a.project_id=p_project
   join canonical.cost_centers c on c.id=l.cost_center_id and c.organization_id=p_org
 ), evidence as (
   select e.cost_center_code,e.event_type,count(*) records,
   case when count(*)=count(distinct e.event_id) and count(*)=count(e.amount) then sum(e.amount)::text end amount_clp,
   min(e.event_at) first_event,max(e.event_at) last_event
   from public.canonical_clp_cost_ledger e cross join bounds t
   where e.organization_id=p_org and e.currency='CLP' and e.origin='CANONICAL'
   and e.event_at>=t.start_at and e.event_at<t.end_at and e.event_at<=public.project_control_monthly_clock_v1()
   and e.cost_center_code in(select a.cost_center_code from allocations a)
   and ((e.event_type='actual_cost' and e.recognition_status='recognized' and e.source_table='canonical.asset_costs')
    or (e.event_type='purchase_commitment' and e.recognition_status='committed' and e.source_table='canonical.purchase_order_lines'))
   group by e.cost_center_code,e.event_type
 ), finance as (
   select c.finance_input,c.progress_id from public.project_control_monthly_closes c
   where c.id=p_close and c.organization_id=p_org and c.project_id=p_project and c.period_start=p_period
 ), previous_close as (
   select c.snapshot->'finance'->>'actual_ytd_clp' previous_ytd
   from public.project_control_monthly_closes c
   where c.organization_id=p_org and c.project_id=p_project and c.period_start=(p_period-interval '1 month')::date
   and extract(month from p_period)>1 and c.status='preliminary'
   order by c.revision desc limit 1
 ), sums as (
   select (select sum(a.amount_clp::numeric)::text from allocations a) annual_clp,
   (select f.finance_input from finance f) fin,(select previous_ytd from previous_close) previous_ytd
 )
 select jsonb_build_object(
   'project',(select jsonb_build_object('id',p.id,'name',p.project_name,'status',p.status,'target_date',p.target_date) from public.engineering_project_intake_v1 p where p.id=p_project and p.organization_id=p_org),
   'period',p_period,'budget',(select to_jsonb(b) from selected_budget b),
   'annual_allocated_clp',s.annual_clp,
   'allocations',coalesce((select jsonb_agg(to_jsonb(a) order by a.cost_center_code,a.line_id) from allocations a),'[]'::jsonb),
   'finance',s.fin,
   'prior_ytd_clp',s.previous_ytd,
   'ytd_bridge_gap_clp',case when s.previous_ytd is not null and s.fin is not null then ((s.fin->>'actual_ytd_clp')::numeric-s.previous_ytd::numeric-(s.fin->>'actual_month_clp')::numeric)::text end,
   'annual_less_actual_ytd_clp',case when s.annual_clp is not null and s.fin is not null then (s.annual_clp::numeric-(s.fin->>'actual_ytd_clp')::numeric)::text end,
   'annual_less_ytd_and_open_clp',case when s.annual_clp is not null and s.fin is not null then (s.annual_clp::numeric-(s.fin->>'actual_ytd_clp')::numeric-(s.fin->>'open_commitments_clp')::numeric)::text end,
   'progress',(select jsonb_build_object('id',g.id,'observed_on',g.observed_on,'physical_progress_pct',g.physical_progress_pct,'source_reference',g.source_reference,'source_document_id',g.source_document_id,'source_document_name',(select d.original_name from public.project_control_monthly_documents_v1(p_org,'engineering') d where d.id=g.source_document_id),'source_sha256',g.source_sha256,'recorded_by',g.recorded_by,'recorded_at',g.recorded_at)
      from public.project_control_progress g join finance f on f.progress_id=g.id where g.organization_id=p_org and g.project_id=p_project),
   'contracts',coalesce((select jsonb_agg(jsonb_build_object('contract_id',c.contract_id,'reference',c.source_reference) order by c.contract_id)
      from public.project_control_contract_links c where c.organization_id=p_org and c.project_id=p_project),'[]'::jsonb),
   'center_evidence',coalesce((select jsonb_agg(to_jsonb(e) order by e.cost_center_code,e.event_type) from evidence e),'[]'::jsonb),
   'accounting_connected',false,'commitments_connected',false,'official_close_enabled',false
 ) from sums s
$$;

create function public.project_control_monthly_workspace_v1(p_org uuid,p_actor uuid,p_period date,p_project uuid default null,p_close uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rights jsonb; chosen public.project_control_monthly_closes%rowtype; selected_project uuid; result jsonb;
begin
 rights:=public.project_control_monthly_access_v1(p_org,p_actor);
 if p_period is null or extract(day from p_period)<>1 or p_period<date '2027-01-01' or p_period>=date '2101-01-01' then raise exception 'Invalid period' using errcode='22023'; end if;
 if p_project is null and p_close is not null then raise exception 'Project required' using errcode='22023'; end if;
 if p_project is not null and not exists(select 1 from public.engineering_project_intake_v1 p where p.id=p_project and p.organization_id=p_org) then raise exception 'Project not found' using errcode='22023'; end if;
 selected_project:=p_project;
 if selected_project is not null then
   select * into chosen from public.project_control_monthly_closes c where c.organization_id=p_org and c.project_id=selected_project and c.period_start=p_period
    and (p_close is null or c.id=p_close) order by c.revision desc limit 1;
   if p_close is not null and chosen.id is null then raise exception 'Close not found' using errcode='22023'; end if;
   result:=coalesce(chosen.snapshot,public.project_control_monthly_snapshot_v1(p_org,selected_project,p_period,chosen.id));
 end if;
 return rights||jsonb_build_object('period',p_period,'official_close_enabled',false,'selected_project',selected_project,
  'selected',case when chosen.id is not null then to_jsonb(chosen)-'snapshot'-'finance_input' end,'detail',result,'live_digest',case when result is not null then md5(result::text) end,
  'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.project_name,'status',p.status,'close_status',last_close.status,'close_id',last_close.id,'revision',last_close.revision) order by p.project_name,p.id)
   from public.engineering_project_intake_v1 p left join lateral (
      select c.id,c.status,c.revision from public.project_control_monthly_closes c where c.organization_id=p_org and c.project_id=p.id and c.period_start=p_period order by c.revision desc limit 1
   ) last_close on true where p.organization_id=p_org),'[]'::jsonb),
  'versions',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'revision',c.revision,'status',c.status,'created_at',c.created_at) order by c.revision desc)
   from public.project_control_monthly_closes c where c.organization_id=p_org and c.project_id=selected_project and c.period_start=p_period),'[]'::jsonb),
  'documents',coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc,d.id) from (select * from public.project_control_monthly_documents_v1(p_org,rights->>'area') order by created_at desc,id limit 250) d),'[]'::jsonb),
  'reviews',coalesce((select jsonb_agg(to_jsonb(r) order by r.reviewed_at,r.id) from public.project_control_close_reviews r where r.organization_id=p_org and r.close_id=chosen.id),'[]'::jsonb),
  'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc,e.id) from public.project_control_monthly_events e where e.organization_id=p_org and e.close_id=chosen.id),'[]'::jsonb),
  'month_ended',(p_period+interval '1 month')::date<=(public.project_control_monthly_clock_v1() at time zone 'America/Santiago')::date
 );
end $$;

create function public.project_control_monthly_mutate_v1(p_org uuid,p_actor uuid,p_period date,p_project uuid,p_action text,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare rights jsonb; actor_area text; c public.project_control_monthly_closes%rowtype; latest public.project_control_monthly_closes%rowtype;
 id_value uuid; f jsonb; snapshot_value jsonb; digest_value text; decision_value text; observed date; pct numeric;
 doc_id uuid; doc_hash text; reference_value text; today date; requires_bridge boolean; new_progress uuid;
begin
 rights:=public.project_control_monthly_access_v1(p_org,p_actor); actor_area:=rights->>'area';
 if (rights->>'can_edit')::boolean is not true then raise exception 'Read only' using errcode='42501'; end if;
 if p_period is null or extract(day from p_period)<>1 or p_period<date '2027-01-01' or p_period>=date '2101-01-01' or jsonb_typeof(p_payload) is distinct from 'object'
    or not exists(select 1 from public.engineering_project_intake_v1 p where p.id=p_project and p.organization_id=p_org)
 then raise exception 'Invalid project or month' using errcode='22023'; end if;
 if p_action is null or p_action not in ('start','finance','progress','submit','review') then raise exception 'Official closing is disabled' using errcode='42501'; end if;
 today:=(public.project_control_monthly_clock_v1() at time zone 'America/Santiago')::date;
 perform pg_advisory_xact_lock(hashtextextended('project-monthly:'||p_org::text||':'||p_project::text||':'||p_period::text,0));
 -- Serialize the decision against budget version approval as well as this project's close.
 if p_action='submit' then perform pg_advisory_xact_lock(hashtextextended('project-budget:'||p_org::text||':'||extract(year from p_period)::int::text,0)); end if;
 select * into latest from public.project_control_monthly_closes x where x.organization_id=p_org and x.project_id=p_project and x.period_start=p_period order by x.revision desc limit 1 for update;
 if p_action='start' then
   if actor_area<>'finance' then raise exception 'Only finance starts a close' using errcode='42501'; end if;
   if latest.id is distinct from (p_payload->>'base_close_id')::uuid or (latest.id is not null and latest.status not in ('returned','preliminary')) then raise exception 'Close changed or already open' using errcode='55000'; end if;
   id_value:=(p_payload->>'request_id')::uuid;
   if id_value is null then raise exception 'Request id required' using errcode='22023'; end if;
   insert into public.project_control_monthly_closes(id,organization_id,project_id,period_start,revision,created_by,base_close_id)
    values(id_value,p_org,p_project,p_period,coalesce(latest.revision,0)+1,p_actor,latest.id);
   insert into public.project_control_monthly_events(organization_id,close_id,actor_id,event_type,event_data)
    values(p_org,id_value,p_actor,'draft_created',jsonb_build_object('base_close_id',latest.id));
   return id_value;
 end if;
 id_value:=(p_payload->>'close_id')::uuid;
 if latest.id is null or latest.id is distinct from id_value then raise exception 'Close changed' using errcode='55000'; end if;
 c:=latest;
 if p_action in ('finance','progress','submit') and (c.status<>'draft' or c.edit_token is distinct from (p_payload->>'edit_token')::uuid) then raise exception 'Draft changed' using errcode='55000'; end if;
 if p_action='finance' then
   if actor_area<>'finance' then raise exception 'Finance only' using errcode='42501'; end if;
   if p_period>today then raise exception 'Period not started' using errcode='22023'; end if;
   f:=p_payload->'finance';
   if jsonb_typeof(f) is distinct from 'object'
      or coalesce(f->>'actual_month_clp','') !~ '^-?[0-9]{1,15}$'
      or coalesce(f->>'actual_ytd_clp','') !~ '^-?[0-9]{1,15}$'
      or coalesce(f->>'open_commitments_clp','') !~ '^[0-9]{1,15}$'
      or coalesce(length(btrim(f->>'accounting_reference')),0) not between 1 and 500
      or coalesce(length(btrim(f->>'commitment_reference')),0) not between 1 and 500
      or coalesce(length(f->>'bridge_reference'),0)>500
      or f->'no_overlap_confirmed' is distinct from 'true'::jsonb
      or not public.project_control_monthly_doc_valid_v1(p_org,'finance',(f->>'accounting_document_id')::uuid,f->>'accounting_sha256')
      or not public.project_control_monthly_doc_valid_v1(p_org,'finance',(f->>'commitment_document_id')::uuid,f->>'commitment_sha256')
      or (extract(month from p_period)=1 and (f->>'actual_month_clp')::numeric<>(f->>'actual_ytd_clp')::numeric)
   then raise exception 'Invalid or unsupported reconciled finance amounts' using errcode='22023'; end if;
   -- Exact period-end assertions may only be recorded after the cutoff.
   if (p_period+interval '1 month')::date>today then raise exception 'Month has not ended' using errcode='22023'; end if;
   f:=jsonb_build_object('actual_month_clp',(f->>'actual_month_clp')::numeric::text,'actual_ytd_clp',(f->>'actual_ytd_clp')::numeric::text,'open_commitments_clp',(f->>'open_commitments_clp')::numeric::text,
     'accounting_document_id',(f->>'accounting_document_id')::uuid,'accounting_document_name',(select d.original_name from public.project_control_monthly_documents_v1(p_org,'finance') d where d.id=(f->>'accounting_document_id')::uuid),'accounting_sha256',f->>'accounting_sha256','accounting_reference',btrim(f->>'accounting_reference'),
     'commitment_document_id',(f->>'commitment_document_id')::uuid,'commitment_document_name',(select d.original_name from public.project_control_monthly_documents_v1(p_org,'finance') d where d.id=(f->>'commitment_document_id')::uuid),'commitment_sha256',f->>'commitment_sha256','commitment_reference',btrim(f->>'commitment_reference'),
     'bridge_reference',nullif(btrim(f->>'bridge_reference'),''),'no_overlap_confirmed',true,'recorded_by',p_actor,'recorded_at',now(),'cutoff',(p_period+interval '1 month - 1 day')::date);
   update public.project_control_monthly_closes set finance_input=f,edit_token=gen_random_uuid() where id=c.id;
   insert into public.project_control_monthly_events(organization_id,close_id,actor_id,event_type,event_data)
   values(p_org,c.id,p_actor,'finance_saved',jsonb_build_object('previous',c.finance_input,'current',f));
 elsif p_action='progress' then
   if actor_area<>'engineering' then raise exception 'Engineering only' using errcode='42501'; end if;
   observed:=(p_payload->>'observed_on')::date;
   doc_id:=(p_payload->>'document_id')::uuid;doc_hash:=p_payload->>'document_sha256';reference_value:=btrim(p_payload->>'reference');
   if observed is null or observed<p_period or observed>=(p_period+interval '1 month')::date or observed>today
     or coalesce(p_payload->>'progress_pct','') !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$'
     or coalesce(length(reference_value),0) not between 1 and 500
     or not public.project_control_monthly_doc_valid_v1(p_org,'engineering',doc_id,doc_hash)
   then raise exception 'Invalid progress evidence' using errcode='22023'; end if;
   pct:=(p_payload->>'progress_pct')::numeric;
   if pct<0 or pct>100 then raise exception 'Progress out of range' using errcode='22023'; end if;
   insert into public.project_control_progress(organization_id,project_id,observed_on,physical_progress_pct,source_reference,recorded_by,source_document_id,source_sha256)
    values(p_org,p_project,observed,pct,reference_value,p_actor,doc_id,doc_hash) returning id into new_progress;
   update public.project_control_monthly_closes set progress_id=new_progress,edit_token=gen_random_uuid() where id=c.id;
   insert into public.project_control_monthly_events(organization_id,close_id,actor_id,event_type,event_data)
    values(p_org,c.id,p_actor,'progress_saved',jsonb_build_object('previous_progress_id',c.progress_id,'progress_id',new_progress));
 elsif p_action='submit' then
   if actor_area<>'finance' then raise exception 'Finance only' using errcode='42501'; end if;
   if (p_period+interval '1 month')::date>today then raise exception 'Month has not ended' using errcode='22023'; end if;
   snapshot_value:=public.project_control_monthly_snapshot_v1(p_org,p_project,p_period,c.id);
   f:=snapshot_value->'finance';
   if snapshot_value->>'annual_allocated_clp' is null or snapshot_value->'budget'='null'::jsonb
    or snapshot_value->'progress'='null'::jsonb or f='null'::jsonb
    or not public.project_control_monthly_doc_valid_v1(p_org,'finance',(f->>'accounting_document_id')::uuid,f->>'accounting_sha256')
    or not public.project_control_monthly_doc_valid_v1(p_org,'finance',(f->>'commitment_document_id')::uuid,f->>'commitment_sha256')
    or not public.project_control_monthly_doc_valid_v1(p_org,'engineering',(snapshot_value->'progress'->>'source_document_id')::uuid,snapshot_value->'progress'->>'source_sha256')
    or not public.project_control_monthly_doc_valid_v1(p_org,'finance',(snapshot_value->'budget'->>'source_document_id')::uuid,snapshot_value->'budget'->>'source_sha256')
    or not public.project_control_monthly_doc_valid_v1(p_org,'finance',(snapshot_value->'budget'->>'approval_document_id')::uuid,snapshot_value->'budget'->>'approval_evidence_sha256')
   then raise exception 'Budget, allocation, finance and progress evidence required' using errcode='22023'; end if;
   requires_bridge:=coalesce((snapshot_value->>'ytd_bridge_gap_clp')::numeric<>0,false);
   if requires_bridge and coalesce(length(btrim(f->>'bridge_reference')),0)=0 then raise exception 'YTD bridge reference required' using errcode='22023'; end if;
   -- The snapshot is calculated at the server boundary and then frozen for all three reviewers.
   digest_value:=md5(snapshot_value::text);
   if digest_value is distinct from p_payload->>'expected_digest' then raise exception 'Source evidence changed; refresh before submission' using errcode='55000'; end if;
   update public.project_control_monthly_closes set status='review',snapshot=snapshot_value,snapshot_digest=digest_value,submitted_at=now(),submitted_by=p_actor,edit_token=gen_random_uuid() where id=c.id;
   insert into public.project_control_monthly_events(organization_id,close_id,actor_id,event_type,event_data)
    values(p_org,c.id,p_actor,'submitted',jsonb_build_object('snapshot_digest',digest_value));
 elsif p_action='review' then
   if c.status<>'review' or c.snapshot_digest is distinct from p_payload->>'snapshot_digest' then raise exception 'Snapshot changed or no longer in review' using errcode='55000'; end if;
   decision_value:=p_payload->>'decision';reference_value:=btrim(p_payload->>'reference');doc_id:=(p_payload->>'document_id')::uuid;doc_hash:=p_payload->>'document_sha256';
   if decision_value is null or decision_value not in ('accepted','returned') or coalesce(length(reference_value),0) not between 1 and 500
      or (decision_value='accepted' and not public.project_control_monthly_doc_valid_v1(p_org,actor_area,doc_id,doc_hash))
      or (decision_value='returned' and (doc_id is not null or doc_hash is not null) and not public.project_control_monthly_doc_valid_v1(p_org,actor_area,doc_id,doc_hash))
   then raise exception 'Review evidence required' using errcode='22023'; end if;
   if exists(select 1 from public.project_control_close_reviews r where r.organization_id=p_org and r.close_id=c.id and r.area=actor_area) then raise exception 'Area already reviewed this snapshot' using errcode='55000'; end if;
   insert into public.project_control_close_reviews(organization_id,close_id,area,reviewer_id,decision,evidence_reference,source_document_id,source_sha256,snapshot_digest)
   values(p_org,c.id,actor_area,p_actor,decision_value,reference_value,doc_id,doc_hash,c.snapshot_digest);
   insert into public.project_control_monthly_events(organization_id,close_id,actor_id,event_type,event_data)
   values(p_org,c.id,p_actor,'review_recorded',jsonb_build_object('area',actor_area,'decision',decision_value,'snapshot_digest',c.snapshot_digest,'document_id',doc_id));
   if decision_value='returned' then
     update public.project_control_monthly_closes set status='returned' where id=c.id;
   elsif (select count(distinct r.area) from public.project_control_close_reviews r where r.organization_id=p_org and r.close_id=c.id and r.decision='accepted' and r.snapshot_digest=c.snapshot_digest)=3 then
     if exists(select 1 from public.project_control_close_reviews r where r.organization_id=p_org and r.close_id=c.id and r.decision='accepted'
        and not public.project_control_monthly_doc_valid_v1(p_org,r.area,r.source_document_id,r.source_sha256)) then raise exception 'Review evidence no longer available' using errcode='22023'; end if;
     update public.project_control_monthly_closes set status='preliminary',preliminary_at=now() where id=c.id;
     insert into public.project_control_monthly_events(organization_id,close_id,actor_id,event_type,event_data)
      values(p_org,c.id,p_actor,'preliminary_ready',jsonb_build_object('snapshot_digest',c.snapshot_digest,'official_close_enabled',false));
   end if;
 end if;
 return c.id;
end $$;

-- Only server RPCs; organization/profile, cargo, permissions and workflow checked in SQL.
revoke all on function public.project_control_monthly_clock_v1() from public,anon,authenticated,service_role;
revoke all on function public.project_control_monthly_access_v1(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.project_control_monthly_documents_v1(uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.project_control_monthly_doc_valid_v1(uuid,text,uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.project_control_monthly_snapshot_v1(uuid,uuid,date,uuid) from public,anon,authenticated,service_role;
revoke all on function public.project_control_monthly_workspace_v1(uuid,uuid,date,uuid,uuid) from public,anon,authenticated;
revoke all on function public.project_control_monthly_mutate_v1(uuid,uuid,date,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.project_control_monthly_workspace_v1(uuid,uuid,date,uuid,uuid) to service_role;
grant execute on function public.project_control_monthly_mutate_v1(uuid,uuid,date,uuid,text,jsonb) to service_role;
