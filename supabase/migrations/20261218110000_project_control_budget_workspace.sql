-- Finance records external authorization, never substitutes for Gerencia/Directorio.
-- No budget amounts, authorizations or allocations are seeded by this migration.
alter table public.project_control_budget_versions
 add column source_file_name text,
 add column source_sha256 text check(source_sha256 ~ '^[a-f0-9]{64}$'),
 add column base_version_id uuid,
 add column source_document_id uuid references public.document_intake_items(id),
 add column approval_authority text check(approval_authority in ('gerencia','directorio')),
 add column approval_document_id uuid references public.document_intake_items(id),
 add column approval_reference text,
 add column approval_decision_date date,
 add column approval_evidence_sha256 text check(approval_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 add foreign key(organization_id,base_version_id) references public.project_control_budget_versions(organization_id,id);

-- All changes must pass the same transaction, permission and audit gates.
revoke insert,update,delete,truncate on public.project_control_budget_versions,public.project_control_budget_lines,public.project_control_allocations from service_role;
grant select on public.project_control_budget_versions,public.project_control_budget_lines,public.project_control_allocations to service_role;

create table public.project_control_budget_events (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 budget_version_id uuid not null,
 actor_id uuid not null references public.profiles(id),
 event_type text not null check(event_type in ('draft_created','allocation_set','external_approval_recorded','superseded')),
 event_data jsonb not null,
 created_at timestamptz not null default now(),
 foreign key(organization_id,budget_version_id) references public.project_control_budget_versions(organization_id,id)
);
alter table public.project_control_budget_events enable row level security;
revoke all on public.project_control_budget_events from public,anon,authenticated,service_role;
grant select on public.project_control_budget_events to service_role;

create function public.project_control_budget_access_v1(p_org uuid,p_actor uuid,p_write boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare access_level text;
begin
 select case when bool_or(m.access_level='ED') then 'ED' when bool_or(m.access_level='LEC') then 'LEC' end into access_level
 from public.profiles p join public.cargos c on c.id=p.cargo_id
 join public.role_matrix m on m.cargo_id=c.id and m.module_key='fin_finanzas'
 where p.id=p_actor and p.organization_id=p_org and p.status='active' and c.name='Gerente de Finanzas';
 if access_level is null or (p_write and access_level<>'ED') then
   raise exception 'Access denied' using errcode='42501';
 end if;
 return access_level='ED';
end $$;

-- Only classified/linked finance documents with a verifiable stored object and digest.
create function public.project_control_budget_documents_v1(p_org uuid)
returns table(id uuid,original_name text,sha256 text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
 select d.id,d.original_name,d.sha256,d.created_at
 from public.document_intake_items d
 where d.organization_id=p_org and d.area='finanzas' and d.storage_bucket='document-intake' and d.status in ('classified','linked')
 and d.sha256 ~ '^[a-f0-9]{64}$'
 and exists(select 1 from storage.objects o where o.bucket_id=d.storage_bucket and o.name=d.storage_path)
$$;

-- A stale confirmation cannot authorize a version whose allocations changed.
create function public.project_control_budget_revision_v1(p_org uuid,p_version uuid)
returns text language sql stable security definer set search_path='' as $$
 select md5(coalesce(jsonb_agg(jsonb_build_array(a.budget_line_id,a.project_id,a.allocated_clp::text,a.source_reference,a.created_at) order by a.budget_line_id,a.project_id)::text,'[]'))
 from public.project_control_allocations a join public.project_control_budget_lines l on l.id=a.budget_line_id
 where a.organization_id=p_org and l.organization_id=p_org and l.budget_version_id=p_version
$$;

create function public.project_control_budget_workspace_v1(p_org uuid,p_actor uuid,p_year integer,p_version uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare editable boolean; selected uuid;
begin
 editable:=public.project_control_budget_access_v1(p_org,p_actor,false);
 if p_year is null or p_year not between 2027 and 2100 then raise exception 'Invalid year' using errcode='22023'; end if;
 select v.id into selected from public.project_control_budget_versions v
 where v.organization_id=p_org and v.fiscal_year=p_year and (p_version is null or v.id=p_version)
 order by v.version desc limit 1;
 if p_version is not null and selected is null then raise exception 'Version not found' using errcode='22023'; end if;
 return (
 with lines as (
 select l.id,l.cost_center_id,c.cost_center_code,c.name,l.annual_amount_clp::text budget_clp,l.source_reference,
 coalesce(a.total,0)::text allocated_clp,(l.annual_amount_clp-coalesce(a.total,0))::text unallocated_clp,
 coalesce(a.details,'[]'::jsonb) allocations
 from public.project_control_budget_lines l
 join canonical.cost_centers c on c.id=l.cost_center_id and c.organization_id=p_org
 left join lateral (
 select sum(x.allocated_clp) total,jsonb_agg(jsonb_build_object('project_id',x.project_id,'project_name',p.project_name,'amount_clp',x.allocated_clp::text,'reference',x.source_reference) order by p.project_name,x.project_id) details
 from public.project_control_allocations x join public.engineering_project_intake_v1 p on p.id=x.project_id and p.organization_id=p_org
 where x.organization_id=p_org and x.budget_line_id=l.id
 ) a on true
 where l.organization_id=p_org and l.budget_version_id=selected
 ), evidence as (
 select e.cost_center_code,e.event_type,count(*) records,
 case when count(*)=count(distinct e.event_id) and count(*)=count(e.amount) then sum(e.amount)::text end amount_clp,
 max(e.event_at) last_event
 from public.canonical_clp_cost_ledger e
 where e.organization_id=p_org and e.currency='CLP'
 and e.event_at >= (make_date(p_year,1,1)::timestamp at time zone 'America/Santiago')
 and e.event_at < (make_date(p_year+1,1,1)::timestamp at time zone 'America/Santiago')
 and e.event_at<=now()
 and e.cost_center_code in(select l.cost_center_code from lines l)
 and ((e.event_type='actual_cost' and e.recognition_status='recognized' and e.source_table='canonical.asset_costs')
 or (e.event_type='purchase_commitment' and e.recognition_status='committed' and e.source_table='canonical.purchase_order_lines'))
 and e.origin='CANONICAL'
 group by e.cost_center_code,e.event_type
 )
 select jsonb_build_object('year',p_year,'can_edit',editable,'selected_id',selected,'revision',public.project_control_budget_revision_v1(p_org,selected),
 'versions',coalesce((select jsonb_agg(to_jsonb(v) order by v.version desc) from public.project_control_budget_versions v where v.organization_id=p_org and v.fiscal_year=p_year),'[]'::jsonb),
 'lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.cost_center_code) from lines l),'[]'::jsonb),
 'evidence',coalesce((select jsonb_agg(to_jsonb(e) order by e.cost_center_code,e.event_type) from evidence e),'[]'::jsonb),
 'centers',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'cost_center_code',c.cost_center_code,'name',c.name) order by c.cost_center_code) from canonical.cost_centers c where c.organization_id=p_org and c.is_active and c.validation_status='valid'),'[]'::jsonb),
 'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'project_name',p.project_name) order by p.project_name,p.id) from public.engineering_project_intake_v1 p where p.organization_id=p_org),'[]'::jsonb),
 'documents',coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc) from public.project_control_budget_documents_v1(p_org) d),'[]'::jsonb),
 'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc,e.id) from public.project_control_budget_events e where e.organization_id=p_org and e.budget_version_id=selected),'[]'::jsonb),
 'accounting_connected',false,'commitments_connected',false,'as_of',now())
 );
end $$;

create function public.project_control_budget_mutate_v1(p_org uuid,p_actor uuid,p_year integer,p_action text,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v public.project_control_budget_versions%rowtype; line public.project_control_budget_lines%rowtype;
 item jsonb; center_id uuid; center_count integer; next_version integer; version_id uuid;
 base_id uuid; requested_id uuid; project_id_value uuid; allocation_amount numeric; previous_amount numeric; allocated numeric;
 source_doc uuid; approval_doc uuid; approval_hash text; decision_date date; authority text; reference_value text; old_approved uuid;
begin
 perform public.project_control_budget_access_v1(p_org,p_actor,true);
 if p_year is null or p_year not between 2027 and 2100 or p_payload is null or jsonb_typeof(p_payload)<>'object' then
   raise exception 'Invalid budget request' using errcode='22023';
 end if;
 -- Serialize all draft, allocation and approval changes within a fiscal year.
 perform pg_advisory_xact_lock(hashtextextended('project-budget:'||p_org::text||':'||p_year::text,0));
 reference_value:=btrim(p_payload->>'reference');
 if reference_value is null or length(reference_value) not between 1 and 500 then raise exception 'Reference required' using errcode='22023'; end if;
 if p_action='create' then
   requested_id:=(p_payload->>'request_id')::uuid;
   base_id:=(p_payload->>'base_version_id')::uuid;
   if requested_id is null or coalesce(p_payload->>'source_sha256','') !~ '^[a-f0-9]{64}$'
      or coalesce(length(p_payload->>'source_file_name'),0) not between 1 and 255
      or jsonb_typeof(p_payload->'lines') is distinct from 'array' then
     raise exception 'Invalid source workbook' using errcode='22023';
   end if;
   if jsonb_array_length(p_payload->'lines') not between 1 and 500 then raise exception 'Invalid line count' using errcode='22023'; end if;
   select * into v from public.project_control_budget_versions where id=requested_id;
   if found then
     if v.organization_id=p_org and v.created_by=p_actor and v.fiscal_year=p_year and v.status='draft'
       and v.source_sha256=p_payload->>'source_sha256' and v.source_reference=reference_value
       and v.source_file_name=p_payload->>'source_file_name' and v.base_version_id is not distinct from base_id then
       return v.id;
     end if;
     raise exception 'Request conflict' using errcode='23505';
   end if;
   select coalesce(max(version),0)+1 into next_version from public.project_control_budget_versions where organization_id=p_org and fiscal_year=p_year;
   if (next_version=1 and base_id is not null) or (next_version>1 and not exists(
     select 1 from public.project_control_budget_versions where id=base_id and organization_id=p_org and fiscal_year=p_year
   )) then raise exception 'Choose a version to revise' using errcode='22023'; end if;
   insert into public.project_control_budget_versions(id,organization_id,fiscal_year,version,source_reference,created_by,source_file_name,source_sha256,base_version_id)
   values(requested_id,p_org,p_year,next_version,reference_value,p_actor,p_payload->>'source_file_name',p_payload->>'source_sha256',base_id);
   for item in select value from jsonb_array_elements(p_payload->'lines') loop
     if coalesce(item->>'amountClp','') !~ '^[0-9]{1,15}$' or coalesce(length(btrim(item->>'sourceReference')),0) not between 1 and 500 then
       raise exception 'Invalid line amount/reference' using errcode='22023';
     end if;
     select count(*) into center_count from canonical.cost_centers c where c.organization_id=p_org and c.cost_center_code=item->>'code' and c.is_active and c.validation_status='valid';
     if center_count<>1 then raise exception 'Invalid or ambiguous cost center' using errcode='22023'; end if;
     select c.id into center_id from canonical.cost_centers c where c.organization_id=p_org and c.cost_center_code=item->>'code' and c.is_active and c.validation_status='valid';
     insert into public.project_control_budget_lines(organization_id,budget_version_id,cost_center_id,annual_amount_clp,source_reference)
     values(p_org,requested_id,center_id,(item->>'amountClp')::numeric,btrim(item->>'sourceReference'));
   end loop;
   insert into public.project_control_budget_events(organization_id,budget_version_id,actor_id,event_type,event_data)
   values(p_org,requested_id,p_actor,'draft_created',jsonb_build_object('source_sha256',p_payload->>'source_sha256','base_version_id',base_id,'line_count',jsonb_array_length(p_payload->'lines')));
   return requested_id;
 elsif p_action in ('allocate','record_approval') then
   version_id:=(p_payload->>'version_id')::uuid;
   select * into v from public.project_control_budget_versions where id=version_id and organization_id=p_org and fiscal_year=p_year for update;
   if not found or v.status<>'draft' then raise exception 'Only a draft can be changed' using errcode='55000'; end if;
   if p_action='allocate' then
     select * into line from public.project_control_budget_lines where id=(p_payload->>'line_id')::uuid and organization_id=p_org and budget_version_id=v.id;
     if not found then raise exception 'Budget line not found' using errcode='22023'; end if;
     project_id_value:=(p_payload->>'project_id')::uuid;
     if not exists(select 1 from public.engineering_project_intake_v1 p where p.id=project_id_value and p.organization_id=p_org)
       or coalesce(p_payload->>'amount_clp','') !~ '^[0-9]{1,15}$' then raise exception 'Invalid project or amount' using errcode='22023'; end if;
     allocation_amount:=(p_payload->>'amount_clp')::numeric;
     select coalesce(sum(a.allocated_clp),0) into allocated from public.project_control_allocations a where a.organization_id=p_org and a.budget_line_id=line.id and a.project_id<>project_id_value;
     if allocated+allocation_amount>line.annual_amount_clp then raise exception 'Allocation exceeds line budget' using errcode='22023'; end if;
     select a.allocated_clp into previous_amount from public.project_control_allocations a where a.organization_id=p_org and a.budget_line_id=line.id and a.project_id=project_id_value;
     if previous_amount::text is distinct from p_payload->>'expected_amount' then raise exception 'Allocation changed' using errcode='55000'; end if;
     insert into public.project_control_allocations(organization_id,project_id,budget_line_id,allocated_clp,source_reference,created_by)
     values(p_org,project_id_value,line.id,allocation_amount,reference_value,p_actor)
     on conflict(project_id,budget_line_id) do update set allocated_clp=excluded.allocated_clp,source_reference=excluded.source_reference,created_by=excluded.created_by,created_at=now();
     insert into public.project_control_budget_events(organization_id,budget_version_id,actor_id,event_type,event_data)
     values(p_org,v.id,p_actor,'allocation_set',jsonb_build_object('line_id',line.id,'project_id',project_id_value,'previous_clp',previous_amount::text,'amount_clp',allocation_amount::text,'reference',reference_value));
   else
     if public.project_control_budget_revision_v1(p_org,v.id) is distinct from p_payload->>'expected_revision' then raise exception 'Allocations changed' using errcode='55000'; end if;
     authority:=p_payload->>'authority'; decision_date:=(p_payload->>'decision_date')::date;
     source_doc:=(p_payload->>'source_document_id')::uuid; approval_doc:=(p_payload->>'approval_document_id')::uuid;
     if authority is null or authority not in ('gerencia','directorio') or decision_date is null
       or decision_date>(now() at time zone 'America/Santiago')::date
       or p_payload->'external_approval_confirmed' is distinct from 'true'::jsonb
       or source_doc is null or approval_doc is null or source_doc=approval_doc or v.source_sha256 is null
       or not exists(select 1 from public.project_control_budget_documents_v1(p_org) d where d.id=source_doc and d.sha256=v.source_sha256)
     then raise exception 'External approval and exact source workbook required' using errcode='22023'; end if;
     select d.sha256 into approval_hash from public.project_control_budget_documents_v1(p_org) d where d.id=approval_doc;
     if approval_hash is null or approval_hash=v.source_sha256 or approval_hash is distinct from p_payload->>'verified_approval_sha256' or v.source_sha256 is distinct from p_payload->>'verified_source_sha256' then raise exception 'Separate approval evidence required' using errcode='22023'; end if;
     if exists(select 1 from public.project_control_budget_versions b where b.organization_id=p_org and b.fiscal_year=p_year and b.id<>v.id and b.approval_evidence_sha256=approval_hash)
       then raise exception 'Authorization document already recorded for another version' using errcode='22023'; end if;
     if not exists(select 1 from public.project_control_budget_lines l where l.budget_version_id=v.id and l.organization_id=p_org)
       or exists(select 1 from public.project_control_budget_lines l join canonical.cost_centers c on c.id=l.cost_center_id
         where l.budget_version_id=v.id and l.organization_id=p_org and (
         c.organization_id<>p_org or c.is_active is distinct from true or c.validation_status is distinct from 'valid'
         or l.annual_amount_clp<(select coalesce(sum(a.allocated_clp),0) from public.project_control_allocations a where a.budget_line_id=l.id and a.organization_id=p_org)))
     then raise exception 'Invalid budget lines' using errcode='22023'; end if;
     select id into old_approved from public.project_control_budget_versions where organization_id=p_org and fiscal_year=p_year and status='approved' and version<v.version;
     if exists(select 1 from public.project_control_budget_versions where organization_id=p_org and fiscal_year=p_year and status='approved' and version>=v.version)
       then raise exception 'A newer version is already authorized' using errcode='55000'; end if;
     if old_approved is not null then
       update public.project_control_budget_versions set status='superseded' where id=old_approved;
       insert into public.project_control_budget_events(organization_id,budget_version_id,actor_id,event_type,event_data)
       values(p_org,old_approved,p_actor,'superseded',jsonb_build_object('replacement_version_id',v.id));
     end if;
     update public.project_control_budget_versions set status='approved',approved_by=p_actor,approved_at=now(),
       source_document_id=source_doc,approval_authority=authority,approval_document_id=approval_doc,
       approval_reference=reference_value,approval_decision_date=decision_date,approval_evidence_sha256=approval_hash
       where id=v.id;
     insert into public.project_control_budget_events(organization_id,budget_version_id,actor_id,event_type,event_data)
     values(p_org,v.id,p_actor,'external_approval_recorded',jsonb_build_object('authority',authority,'decision_date',decision_date,'reference',reference_value,'source_document_id',source_doc,'approval_document_id',approval_doc,'approval_sha256',approval_hash));
   end if;
   return v.id;
 end if;
 raise exception 'Unsupported action' using errcode='22023';
end $$;
revoke all on function public.project_control_budget_access_v1(uuid,uuid,boolean) from public,anon,authenticated,service_role;
revoke all on function public.project_control_budget_revision_v1(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.project_control_budget_documents_v1(uuid) from public,anon,authenticated,service_role;
revoke all on function public.project_control_budget_workspace_v1(uuid,uuid,integer,uuid) from public,anon,authenticated;
revoke all on function public.project_control_budget_mutate_v1(uuid,uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.project_control_budget_workspace_v1(uuid,uuid,integer,uuid) to service_role;
grant execute on function public.project_control_budget_mutate_v1(uuid,uuid,integer,text,jsonb) to service_role;
