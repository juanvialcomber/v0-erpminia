-- Read-only Laudus/canonical reconciliation facts; only proposals and audited observations, no confirmed attribution.
-- Does not write back to Laudus, accounting, procurement, budgets or preliminary/official close.
create table public.project_control_reconciliation_reviews (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 source_kind text not null check(source_kind in ('accounting','invoice','order','asset_cost')),
 record_key text not null check(length(record_key) between 1 and 100),
 line_key text not null check(length(line_key)<=120),
 revision integer not null check(revision>0),
 source_fingerprint text not null check(source_fingerprint ~ '^[a-f0-9]{32}$'),
 source_snapshot jsonb not null,
 decision text not null check(decision in ('observed','returned')),
 source_document_id uuid references public.document_intake_items(id),
 source_sha256 text check(source_sha256 ~ '^[a-f0-9]{64}$'),
 review_reference text not null check(length(btrim(review_reference)) between 1 and 500),
 reviewed_by uuid not null references public.profiles(id),
 reviewed_at timestamptz not null default now(),
 unique(organization_id,source_kind,record_key,line_key,revision),
 check((source_document_id is null)=(source_sha256 is null))
);
alter table public.project_control_reconciliation_reviews enable row level security;
revoke all on public.project_control_reconciliation_reviews from public,anon,authenticated,service_role;
grant select on public.project_control_reconciliation_reviews to service_role;

-- Scoped lookup indexes: avoid scanning an entire ledger to resolve a native item ID.
create index if not exists project_recon_laudus_order_item_idx on integration.laudus_purchase_order_lines(organization_id,source_id,line_external_key);
create index if not exists project_recon_laudus_trace_idx on integration.laudus_purchase_invoice_item_traces(organization_id,source_id,invoice_external_id);
create index if not exists project_recon_laudus_trace_origin_idx on integration.laudus_purchase_invoice_item_traces(organization_id,source_id,origin_id) where origin_step='2';
create index if not exists project_recon_laudus_invoice_period_idx on integration.laudus_purchase_invoices(organization_id,issued_date);
create index if not exists project_recon_laudus_order_period_idx on integration.laudus_purchase_orders(organization_id,issued_date);
create index if not exists project_recon_laudus_accounting_identity_idx on integration.laudus_accounting_entries(organization_id,external_id);
create index if not exists project_recon_laudus_accounting_period_idx on integration.laudus_accounting_entries(organization_id,entry_date);
create index if not exists project_recon_canonical_order_identity_idx on canonical.purchase_orders(organization_id,order_number,order_date);
create index if not exists project_recon_canonical_order_lines_idx on canonical.purchase_order_lines(organization_id,purchase_order_id);
create index if not exists project_recon_canonical_asset_period_idx on canonical.asset_costs(organization_id,transaction_date);
create index if not exists project_recon_invoice_identity_idx on integration.laudus_purchase_invoices(organization_id,btrim(doc_number),regexp_replace(upper(btrim(supplier_tax_id)),'[. -]','','g'));
create index if not exists project_recon_order_identity_idx on integration.laudus_purchase_orders(organization_id,btrim(order_number),regexp_replace(upper(btrim(supplier_tax_id)),'[. -]','','g'));

create function public.project_control_recon_number_v1(p_value text)
returns numeric language sql immutable set search_path='' as $$
 select case when p_value ~ '^[0-9]{1,15}(\.[0-9]{1,4})?$' then p_value::numeric end
$$;
create function public.project_control_recon_rut_v1(p_value text)
returns text language sql immutable set search_path='' as $$
 select case when regexp_replace(upper(btrim(p_value)),'[. -]','','g') ~ '^[0-9]{7,8}[0-9K]$'
 then regexp_replace(upper(btrim(p_value)),'[. -]','','g') end
$$;

-- Only a candidate. An annual allocation is not proof of the project's cost.
create function public.project_control_recon_candidates_v1(p_org uuid,p_period date,p_center uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 with b as (
   select v.id,v.version from public.project_control_budget_versions v
   where v.organization_id=p_org and v.fiscal_year=extract(year from p_period)::integer
     and v.status in ('approved','superseded') and v.approval_authority in ('gerencia','directorio')
     and v.approval_decision_date<(p_period+interval '1 month')::date and v.approved_at<=now()
     and v.source_document_id is not null and v.approval_document_id is not null
     and v.source_sha256 is not null and v.approval_evidence_sha256 is not null
     and exists(select 1 from public.project_control_budget_documents_v1(p_org) d where d.id=v.source_document_id and d.sha256=v.source_sha256)
     and exists(select 1 from public.project_control_budget_documents_v1(p_org) d where d.id=v.approval_document_id and d.sha256=v.approval_evidence_sha256)
   order by v.version desc limit 1
 ), candidates as (
   select distinct p.id,p.project_name from b
   join public.project_control_budget_lines l on l.budget_version_id=b.id and l.organization_id=p_org and l.cost_center_id=p_center
   join public.project_control_allocations a on a.budget_line_id=l.id and a.organization_id=p_org and a.allocated_clp>0
   join public.engineering_project_intake_v1 p on p.id=a.project_id and p.organization_id=p_org
 )
 select jsonb_build_object('budget_version',(select version from b),'budget_version_id',(select id from b),
 'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.project_name) order by p.project_name,p.id) from candidates p),'[]'::jsonb))
$$;

-- Order identity: explicit observed folio + supplier + date. Native internal ID is never silently substituted for a missing folio.
-- Nominal order-line amount is historical evidence, NOT current un-invoiced balance.
create function public.project_control_recon_order_v1(p_org uuid,p_id uuid,p_period date)
returns jsonb language sql stable security definer set search_path='' as $$
 with o as (
   select x.*,public.project_control_recon_rut_v1(x.supplier_tax_id) rut,nullif(btrim(x.order_number),'') folio
   from integration.laudus_purchase_orders x where x.organization_id=p_org and x.id=p_id
 ), lines as (
   select count(*) n,count(distinct l.line_external_key) distinct_n,count(*) filter(where nullif(btrim(l.line_external_key),'') is null or l.line_total is null or l.quantity is null or l.unit_price is null
    or l.quantity<0 or l.unit_price<0 or l.line_total<0 or abs(l.line_total-l.quantity*l.unit_price)>0.01) invalid_n,
    sum(l.line_total) nominal,
    md5(coalesce(jsonb_agg(jsonb_build_array(l.id,l.line_external_key,l.quantity::text,l.unit_price::text,l.line_total::text,l.product_external_id) order by l.id)::text,'[]')) line_digest
   from o join integration.laudus_purchase_order_lines l on l.organization_id=o.organization_id and l.source_id=o.source_id and l.purchase_order_external_id=o.external_id
 ), identities as (
   select count(*) n from o join integration.laudus_purchase_orders x on x.organization_id=o.organization_id
   and btrim(x.order_number)=o.folio and regexp_replace(upper(btrim(x.supplier_tax_id)),'[. -]','','g')=o.rut
 ), canonical_matches as (
   select c.id,c.order_number,c.order_date,c.currency,c.net_amount,c.total_amount,c.cost_center_code,c.validation_status
   from o join canonical.purchase_orders c on c.organization_id=o.organization_id and c.order_number=o.folio
   and public.project_control_recon_rut_v1(c.supplier_tax_id)=o.rut and c.order_date=(o.issued_date at time zone 'America/Santiago')::date
 ), canonical_one as (
   select c.* from canonical_matches c where (select count(*) from canonical_matches)=1
 ), center_lines as (
   select count(*) n,count(distinct nullif(btrim(l.cost_center_code),'')) distinct_centers,
     count(*) filter(where nullif(btrim(l.cost_center_code),'') is null or l.validation_status<>'valid' or l.validation_status is null or l.net_amount is null or l.net_amount<0) missing,
     sum(l.net_amount) canonical_net,
     min(nullif(btrim(l.cost_center_code),'')) center_code,
     md5(coalesce(jsonb_agg(jsonb_build_array(l.id,l.cost_center_code,l.validation_status,l.net_amount::text) order by l.id)::text,'[]')) center_digest
   from canonical_one c join canonical.purchase_order_lines l on l.organization_id=p_org and l.purchase_order_id=c.id
 ), center_match as (
   select c.id,c.cost_center_code,c.name from canonical.cost_centers c cross join center_lines l cross join canonical_one co
   where c.organization_id=p_org and c.cost_center_code=l.center_code and c.is_active and c.validation_status='valid'
     and l.n>0 and l.distinct_centers=1 and l.missing=0 and l.canonical_net=co.net_amount
     and (nullif(btrim(co.cost_center_code),'') is null or btrim(co.cost_center_code)=l.center_code)
 ), valid_center as (select c.* from center_match c where (select count(*) from center_match)=1),
 status as (
   select case
    when o.folio is null or o.rut is null or nullif(btrim(o.external_id),'') is null then 'identity_missing'
    when i.n<>1 then 'duplicate_identity'
    when l.n=0 then 'missing_lines'
    when l.n<>l.distinct_n or l.invalid_n>0 then 'line_conflict'
    when o.currency is distinct from 'CLP' or o.net_amount is null or o.total_amount is null or o.net_amount<0 or o.total_amount<o.net_amount then 'metadata_missing'
    when l.nominal is distinct from o.net_amount then 'amount_difference'
    when (select count(*) from canonical_matches)<>1 then 'canonical_ambiguous'
    when o.canonical_purchase_order_id is not null and o.canonical_purchase_order_id is distinct from (select id from canonical_one) then 'canonical_conflict'
    when not exists(select 1 from canonical_one c where c.currency='CLP' and c.net_amount=o.net_amount and c.total_amount=o.total_amount and c.validation_status='valid') then 'canonical_conflict'
    when (select count(*) from valid_center)<>1 then 'center_ambiguous'
    else 'document_consistent' end code
   from o cross join lines l cross join identities i
 )
 select jsonb_build_object('record_key',o.id::text,'line_key','','source_kind','order','source_id',o.source_id,'external_id',o.external_id,
  'source_date',(o.issued_date at time zone 'America/Santiago')::date,'folio',o.folio,'supplier',o.supplier_name,'supplier_rut',o.rut,
  'currency',o.currency,'source_total',o.total_amount::text,'source_net',o.net_amount::text,'nominal_lines',l.nominal::text,
  'line_count',l.n,'line_digest',l.line_digest,'source_payload_hash',o.payload_hash,'status',s.code,'eligible',s.code='document_consistent',
  'canonical_order_id',(select id from canonical_one),'canonical_match_count',(select count(*) from canonical_matches),
  'explicit_order_link',o.canonical_purchase_order_id,'canonical_center_digest',(select center_digest from center_lines),
  'center_id',(select id from valid_center),'center_code',(select cost_center_code from valid_center),
  'center_name',(select name from valid_center),'canonical_center_count',(select distinct_centers from center_lines),
  'candidate',public.project_control_recon_candidates_v1(p_org,p_period,(select id from valid_center)),
  'financial_amount_authoritative',false)
 from o cross join lines l cross join status s
$$;

-- Invoice-native item -> order-native item, never a numeric header coincidence, never a guessed product/date match.
create function public.project_control_recon_invoice_v1(p_org uuid,p_id uuid,p_period date)
returns jsonb language sql stable security definer set search_path='' as $$
 with i as (
   select x.*,public.project_control_recon_rut_v1(x.supplier_tax_id) rut,nullif(btrim(x.doc_number),'') folio
   from integration.laudus_purchase_invoices x where x.organization_id=p_org and x.id=p_id
 ), lines as (
   select l.* from i join integration.laudus_purchase_invoice_lines l on l.organization_id=i.organization_id and l.source_id=i.source_id and l.invoice_external_id=i.external_id
 ), line_summary as (
   select count(*) n,count(distinct l.line_external_key) distinct_n,
     count(*) filter(where nullif(btrim(l.line_external_key),'') is null or l.line_external_key!~'^[0-9]+$' or l.line_total is null or l.quantity is null or l.unit_price is null or l.quantity<0 or l.unit_price<0 or l.line_total<0 or abs(l.line_total-l.quantity*l.unit_price)>0.01) invalid_n,
     sum(l.line_total) nominal,md5(coalesce(jsonb_agg(jsonb_build_array(l.id,l.line_external_key,l.quantity::text,l.unit_price::text,l.line_total::text,l.product_external_id) order by l.id)::text,'[]')) line_digest
   from lines l
 ), identity_count as (
   select count(*) n from i join integration.laudus_purchase_invoices x on x.organization_id=i.organization_id
   and btrim(x.doc_number)=i.folio and regexp_replace(upper(btrim(x.supplier_tax_id)),'[. -]','','g')=i.rut
 ), traces as (
   select t.* from i join integration.laudus_purchase_invoice_item_traces t on t.organization_id=i.organization_id and t.source_id=i.source_id
   and t.invoice_external_id=i.external_id and t.laudus_purchase_invoice_id=i.laudus_purchase_invoice_id
 ), trace_matches as (
   select t.id,t.invoice_item_id,t.trace_id,t.origin_step,t.origin_id,t.origin_doc_number,
     (select count(*) from lines l where l.line_external_key=t.invoice_item_id::text) invoice_line_n,
     matches.n,matches.order_id,matches.over_quantity,matches.claim_digest
   from traces t cross join i
   cross join lateral (
     select count(*) n,(array_agg(o.id order by o.id))[1] order_id,coalesce(bool_or(claims.quantity>ol.quantity),false) over_quantity,
       md5(coalesce(jsonb_agg(jsonb_build_array(ol.id,claims.digest) order by ol.id)::text,'[]')) claim_digest
     from integration.laudus_purchase_order_lines ol join integration.laudus_purchase_orders o
       on o.organization_id=ol.organization_id and o.source_id=ol.source_id and o.external_id=ol.purchase_order_external_id
     -- All distinct observed invoice items claiming this purchase item; duplicate trace rows
     -- do not multiply the quantity. Over-quantity is an exception, not an open balance.
     cross join lateral (
       select coalesce(sum(q.quantity),0) quantity,md5(coalesce(jsonb_agg(jsonb_build_array(q.id,q.quantity::text) order by q.id)::text,'[]')) digest
       from (
         select distinct il.id,il.quantity
         from integration.laudus_purchase_invoice_item_traces ct
         join integration.laudus_purchase_invoices ci on ci.organization_id=ct.organization_id and ci.source_id=ct.source_id
           and ci.external_id=ct.invoice_external_id and ci.laudus_purchase_invoice_id=ct.laudus_purchase_invoice_id
         join integration.laudus_purchase_invoice_lines il on il.organization_id=ci.organization_id and il.source_id=ci.source_id
           and il.invoice_external_id=ci.external_id and il.line_external_key=ct.invoice_item_id::text
         where ct.organization_id=p_org and ct.source_id=ol.source_id and ct.origin_id=t.origin_id and ct.origin_step='2'
           and ci.issued_date>=o.issued_date and ci.issued_date<=now()
           and public.project_control_recon_rut_v1(ci.supplier_tax_id)=i.rut
           and (ct.origin_doc_number is null or o.order_number is null or ct.origin_doc_number::text=btrim(o.order_number))
           and il.product_external_id=ol.product_external_id and il.quantity>0
       ) q
     ) claims
     where t.origin_step='2' and ol.organization_id=p_org and ol.source_id=i.source_id and ol.line_external_key=t.origin_id::text
       and i.rut is not null and public.project_control_recon_rut_v1(o.supplier_tax_id)=i.rut
       and (i.supplier_external_id is null or o.supplier_external_id is null or i.supplier_external_id=o.supplier_external_id)
       and exists(select 1 from lines l where l.line_external_key=t.invoice_item_id::text
         and nullif(l.product_external_id,'') is not null and l.product_external_id=ol.product_external_id
         and l.quantity>0 and l.quantity<=ol.quantity and l.unit_price=ol.unit_price)
       and (t.origin_doc_number is null or o.order_number is null or btrim(o.order_number)=t.origin_doc_number::text)
       and o.issued_date is not null and o.issued_date<=i.issued_date and o.issued_date<=now()
   ) matches
 ), trace_summary as (
   select count(*) n,count(distinct t.trace_id) distinct_n,
    count(*) filter(where t.n<>1 or t.invoice_line_n<>1 or t.trace_id is null or t.origin_step<>'2') invalid_n,
    count(*) filter(where t.over_quantity) over_quantity_items,
    count(distinct t.invoice_item_id) covered_items,count(distinct t.origin_id) distinct_origins,count(distinct t.order_id) orders,
    (array_agg(t.order_id order by t.id) filter(where t.n=1))[1] order_id,
    md5(coalesce(jsonb_agg(jsonb_build_array(t.id,t.invoice_item_id,t.trace_id,t.origin_step,t.origin_id,t.origin_doc_number,t.n,t.order_id,t.over_quantity,t.claim_digest) order by t.id)::text,'[]')) trace_digest
   from trace_matches t
 ), sync as (
   select s.status,s.trace_count,s.laudus_purchase_invoice_id from i join integration.laudus_purchase_invoice_trace_sync s
     on s.organization_id=i.organization_id and s.invoice_external_id=i.external_id
   where s.laudus_purchase_invoice_id=i.laudus_purchase_invoice_id
     and (select count(*) from integration.laudus_purchase_invoices x where x.organization_id=i.organization_id and x.external_id=i.external_id)=1
 ), native as (
   select t.*,case when t.n=0 then 'trace_missing'
     when not exists(select 1 from sync s where s.status='complete' and s.trace_count=t.n) then 'trace_incomplete'
     when t.n<>t.distinct_n or t.invalid_n>0 or t.covered_items<>l.n or t.n<>t.covered_items or t.n<>t.distinct_origins then 'trace_incomplete'
     when t.orders<>1 then 'trace_split'
     when t.over_quantity_items>0 then 'trace_over_quantity'
     else 'exact_item_chain' end trace_status
   from trace_summary t cross join line_summary l
 ), linked as (
   select n.*,case when n.trace_status='exact_item_chain' then public.project_control_recon_order_v1(p_org,n.order_id,p_period) end order_evidence from native n
 ), status as (
   select case
     when i.folio is null or i.rut is null or nullif(btrim(i.external_id),'') is null then 'identity_missing'
     when k.n<>1 then 'duplicate_identity'
     when l.n=0 then 'missing_lines'
     when l.n<>l.distinct_n or l.invalid_n>0 then 'line_conflict'
     when i.currency is distinct from 'CLP' or i.net_amount is null or i.total_amount is null or i.net_amount<0 or i.total_amount<i.net_amount then 'metadata_missing'
     when l.nominal is distinct from i.net_amount then 'amount_difference'
     when n.trace_status<>'exact_item_chain' then n.trace_status
     when coalesce(n.order_evidence->>'status','')<>'document_consistent' then 'order_gap'
     else 'document_consistent' end code
   from i cross join line_summary l cross join identity_count k cross join linked n
 )
 select jsonb_build_object('record_key',i.id::text,'line_key','','source_kind','invoice','source_id',i.source_id,'external_id',i.external_id,
  'source_date',(i.issued_date at time zone 'America/Santiago')::date,'folio',i.folio,'supplier',i.supplier_name,'supplier_rut',i.rut,
  'currency',i.currency,'source_total',i.total_amount::text,'source_net',i.net_amount::text,'nominal_lines',l.nominal::text,'line_count',l.n,
  'line_digest',l.line_digest,'source_payload_hash',i.payload_hash,'status',s.code,'eligible',s.code='document_consistent',
  'trace_status',n.trace_status,'trace_count',n.n,'over_quantity_items',n.over_quantity_items,'covered_items',n.covered_items,'trace_digest',n.trace_digest,
  'order_evidence',n.order_evidence,'center_id',n.order_evidence->'center_id','center_code',n.order_evidence->'center_code','center_name',n.order_evidence->'center_name',
  'candidate',coalesce(n.order_evidence->'candidate',public.project_control_recon_candidates_v1(p_org,p_period,null)),
  'financial_amount_authoritative',false)
 from i cross join line_summary l cross join linked n cross join status s
$$;

-- Expand the native nested ledger only. Flattened single-line/header records are not a complete journal.
create function public.project_control_recon_rows_v1(p_org uuid,p_period date,p_kind text,p_record text default null)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if p_kind='order' then
   return query select public.project_control_recon_order_v1(p_org,o.id,p_period)
   from integration.laudus_purchase_orders o where o.organization_id=p_org and o.issued_date>=(p_period::timestamp at time zone 'America/Santiago')
   and o.issued_date<((p_period+interval '1 month')::timestamp at time zone 'America/Santiago') and o.issued_date<=now()
   and (p_record is null or o.id::text=p_record);
 elsif p_kind='invoice' then
   return query select public.project_control_recon_invoice_v1(p_org,i.id,p_period)
   from integration.laudus_purchase_invoices i where i.organization_id=p_org and i.issued_date>=(p_period::timestamp at time zone 'America/Santiago')
   and i.issued_date<((p_period+interval '1 month')::timestamp at time zone 'America/Santiago') and i.issued_date<=now()
   and (p_record is null or i.id::text=p_record);
 elsif p_kind='asset_cost' then
   return query select jsonb_build_object('record_key',a.id::text,'line_key','','source_kind','asset_cost','external_id',a.id::text,
    'source_date',a.transaction_date,'folio',a.document_number,'currency',a.currency,'source_total',a.total_cost::text,'source_payload_hash',a.source_hash,
    'asset_code',a.asset_code,'source_reference',concat_ws(' · ',a.source_file,a.source_sheet,a.source_row::text),
    'status',case when c.n<>1 then 'center_ambiguous' when a.currency is distinct from 'CLP' or a.total_cost is null or a.validation_status is distinct from 'valid' then 'metadata_missing' else 'asset_evidence_only' end,
    'eligible',false,'center_code',a.cost_center_code,'center_id',c.center_id,'center_name',c.center_name,
    'candidate',public.project_control_recon_candidates_v1(p_org,p_period,c.center_id),'financial_amount_authoritative',false)
   from canonical.asset_costs a cross join lateral (
     select count(*) n,case when count(*)=1 then (array_agg(k.id))[1] end center_id,case when count(*)=1 then min(k.name) end center_name
     from canonical.cost_centers k where k.organization_id=p_org and k.cost_center_code=a.cost_center_code and k.is_active and k.validation_status='valid'
   ) c where a.organization_id=p_org and a.transaction_date>=p_period and a.transaction_date<(p_period+interval '1 month')::date and a.transaction_date<=(now() at time zone 'America/Santiago')::date
   and (p_record is null or a.id::text=p_record);
 elsif p_kind='accounting' then
   return query
   with base as (
     select e.*,(select count(*) from integration.laudus_accounting_entries d where d.organization_id=e.organization_id and d.external_id=e.external_id) external_count,case when jsonb_typeof(e.source_payload->'lines')='array' then e.source_payload->'lines' else '[]'::jsonb end native_lines
     from integration.laudus_accounting_entries e where e.organization_id=p_org and e.entry_date>=(p_period::timestamp at time zone 'America/Santiago')
     and e.entry_date<((p_period+interval '1 month')::timestamp at time zone 'America/Santiago') and e.entry_date<=now()
     and (p_record is null or e.id::text=p_record)
   ), expanded as (
     select b.id,e.ordinality,e.value line,e.value->>'lineId' native_id,e.value->'account'->>'accountNumber' account_number,e.value->'account'->>'name' account_name,
       e.value->'costCenter'->>'costCenterId' external_center,e.value->>'currencyCode' currency,e.value->>'document' document_hint,
       public.project_control_recon_number_v1(e.value->>'debit') debit,public.project_control_recon_number_v1(e.value->>'credit') credit,
       count(*) over(partition by b.id,e.value->>'lineId') duplicate_n
     from base b cross join lateral jsonb_array_elements(b.native_lines) with ordinality e(value,ordinality)
   ), journals as (
     select x.id,count(*) n,count(*) filter(where x.native_id is null or x.native_id!~'^[0-9]+$' or x.duplicate_n<>1 or x.debit is null or x.credit is null or (x.debit>0 and x.credit>0) or x.currency is distinct from 'CLP' or nullif(btrim(x.account_number),'') is null) invalid_n,
       sum(x.debit) debit,sum(x.credit) credit,md5(jsonb_agg(x.line order by x.ordinality)::text) journal_digest
     from expanded x group by x.id
   ), facts as (
     select b.id,b.source_id,b.external_id,b.entry_number,b.entry_date,b.payload_hash,b.source_payload->>'approved' approved,
       x.native_id,x.ordinality,x.duplicate_n,x.account_number,x.account_name,x.document_hint,x.currency,x.debit,x.credit,x.external_center,j.n,j.invalid_n,j.journal_digest,j.debit total_debit,j.credit total_credit,
       c.n center_count,c.center_id,c.center_code,c.center_name,
       case when nullif(btrim(b.external_id),'') is null or b.external_count<>1 then 'duplicate_identity'
         when j.n is null then 'journal_detail_missing'
         when b.source_payload->>'approved' is distinct from 'true' then 'journal_not_approved'
         when j.invalid_n>0 or j.debit is distinct from j.credit then 'journal_conflict'
         when c.n<>1 then 'center_ambiguous' else 'journal_line_consistent' end code
     from base b left join expanded x on x.id=b.id left join journals j on j.id=b.id
     cross join lateral (
       select count(*) n,case when count(*)=1 then (array_agg(k.id))[1] end center_id,case when count(*)=1 then min(k.cost_center_code) end center_code,case when count(*)=1 then min(k.name) end center_name
       from integration.laudus_cost_centers lc join canonical.cost_centers k on k.id=lc.canonical_cost_center_id and k.organization_id=p_org
       where lc.organization_id=p_org and lc.source_id=b.source_id and lc.external_id=x.external_center and lc.reconciliation_status='matched'
       and lc.discontinued is false and k.is_active and k.validation_status='valid'
     ) c
   )
   select jsonb_build_object('record_key',f.id::text,'line_key',case when f.ordinality is null then '' when f.native_id is not null and f.native_id~'^[0-9]+$' and f.duplicate_n=1 then f.native_id else 'invalid:'||f.ordinality::text end,
     'source_kind','accounting','source_id',f.source_id,'external_id',f.external_id,'source_date',(f.entry_date at time zone 'America/Santiago')::date,'folio',f.entry_number,
     'currency',f.currency,'source_payload_hash',f.payload_hash,'approved',f.approved,'account_number',f.account_number,'account_name',f.account_name,
     'document_hint',f.document_hint,'debit',f.debit::text,'credit',f.credit::text,'source_total',case when f.code='journal_line_consistent' then (f.debit-f.credit)::text end,
     'journal_digest',f.journal_digest,'journal_line_count',f.n,'journal_invalid_lines',f.invalid_n,'journal_debit',f.total_debit::text,'journal_credit',f.total_credit::text,
     'external_center',f.external_center,'center_id',f.center_id,'center_code',f.center_code,'center_name',f.center_name,
     'status',f.code,'eligible',f.code='journal_line_consistent',
     'candidate',public.project_control_recon_candidates_v1(p_org,p_period,f.center_id),'financial_amount_authoritative',false)
   from facts f;
 else raise exception 'Unsupported source' using errcode='22023';
 end if;
end $$;

create function public.project_control_recon_workspace_v1(p_org uuid,p_actor uuid,p_period date,p_kind text,p_project uuid default null,p_filter text default 'all',p_offset integer default 0,p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare editable boolean;
begin
 editable:=public.project_control_budget_access_v1(p_org,p_actor,false);
 if p_period is null or extract(day from p_period)<>1 or p_period<date '2019-01-01' or p_period>=date '2101-01-01'
   or p_kind is null or p_kind not in ('accounting','invoice','order','asset_cost')
   or p_filter is null or p_filter not in ('all','pending','eligible','stale','reviewed')
   or p_offset is null or p_offset<0 or p_offset>100000 or p_limit is null or p_limit not between 1 and 100
   or (p_project is not null and not exists(select 1 from public.engineering_project_intake_v1 p where p.id=p_project and p.organization_id=p_org))
 then raise exception 'Invalid reconciliation filters' using errcode='22023'; end if;
 return (
 with raw as (
   select f,md5(f::text) fingerprint from public.project_control_recon_rows_v1(p_org,p_period,p_kind,null) f
 ), observed as (
   select r.f,r.fingerprint,
     case when v.id is null then 'pending' when v.source_fingerprint<>r.fingerprint or (v.source_document_id is not null and not exists(select 1 from public.project_control_budget_documents_v1(p_org) d where d.id=v.source_document_id and d.sha256=v.source_sha256)) then 'stale' else v.decision end review_state,
     case when v.id is not null then to_jsonb(v)-'source_snapshot' end last_review
   from raw r left join lateral (
     select q.* from public.project_control_reconciliation_reviews q where q.organization_id=p_org and q.source_kind=p_kind and q.record_key=r.f->>'record_key' and q.line_key=r.f->>'line_key' order by q.revision desc limit 1
   ) v on true
 ), scoped as (
   select * from observed o where p_project is null
    or (o.f->'eligible'='true'::jsonb and exists(select 1 from jsonb_array_elements(coalesce(o.f->'candidate'->'projects','[]'::jsonb)) p where p->>'id'=p_project::text))
 ), filtered as (
   select * from scoped s where p_filter='all'
    or (p_filter='pending' and s.review_state in ('pending','stale','returned'))
    or (p_filter='eligible' and s.f->'eligible'='true'::jsonb and s.review_state in ('pending','stale','returned'))
    or (p_filter='stale' and s.review_state='stale')
    or (p_filter='reviewed' and s.review_state='observed')
 ), page as (
   select f||jsonb_build_object('fingerprint',fingerprint,'review_state',review_state,'last_review',last_review) row
   from filtered order by f->>'source_date' desc,f->>'record_key',f->>'line_key' offset p_offset limit p_limit
 )
 select jsonb_build_object('period',p_period,'kind',p_kind,'can_edit',editable,'official_close_enabled',false,'accounting_connected',false,
   'commitments_connected',false,'assignment_enabled',false,'rows',coalesce((select jsonb_agg(p.row order by p.row->>'source_date' desc,p.row->>'record_key',p.row->>'line_key') from page p),'[]'::jsonb),
   'total',(select count(*) from filtered),'scope_total',(select count(*) from scoped),
   'unscoped_total',(select count(*) from observed),
   'status_counts',coalesce((select jsonb_object_agg(s.status,s.n) from (select f->>'status' status,count(*) n from scoped group by f->>'status') s),'{}'::jsonb),
   'review_counts',coalesce((select jsonb_object_agg(s.review_state,s.n) from (select review_state,count(*) n from scoped group by review_state) s),'{}'::jsonb),
   'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.project_name,'status',p.status) order by p.project_name,p.id) from public.engineering_project_intake_v1 p where p.organization_id=p_org),'[]'::jsonb),
   'documents',case when editable then coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc,d.id)
     from (select * from public.project_control_budget_documents_v1(p_org) order by created_at desc,id limit 250) d),'[]'::jsonb) else '[]'::jsonb end,
   'coverage_semantics','Diagnostic source evidence only. Project assignments, account classification, aggregated costs and open commitments are not confirmed.'
 )
 );
end $$;

create function public.project_control_recon_review_v1(p_org uuid,p_actor uuid,p_period date,p_kind text,p_record text,p_line text,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare fact jsonb; old public.project_control_reconciliation_reviews%rowtype; next_id uuid; decision_value text; document_value uuid; digest_value text; ref_value text;
begin
 perform public.project_control_budget_access_v1(p_org,p_actor,true);
 if p_period is null or extract(day from p_period)<>1 or p_period<date '2019-01-01' or p_period>=date '2101-01-01'
    or p_kind is null or p_kind not in ('accounting','invoice','order','asset_cost') or p_record is null or length(p_record) not between 1 and 100
    or p_line is null or length(p_line)>120 or jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Invalid review request' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('project-recon:'||p_org::text||':'||p_kind||':'||p_record||':'||p_line,0));
 select f into fact from public.project_control_recon_rows_v1(p_org,p_period,p_kind,p_record) f where f->>'line_key'=p_line;
 if fact is null or md5(fact::text) is distinct from p_payload->>'fingerprint' then raise exception 'Source changed' using errcode='55000'; end if;
 select * into old from public.project_control_reconciliation_reviews r where r.organization_id=p_org and r.source_kind=p_kind and r.record_key=p_record and r.line_key=p_line order by r.revision desc limit 1;
 if old.id is distinct from (p_payload->>'expected_review_id')::uuid then raise exception 'Review changed' using errcode='55000'; end if;
 decision_value:=p_payload->>'decision';document_value:=(p_payload->>'document_id')::uuid;digest_value:=p_payload->>'document_sha256';ref_value:=btrim(p_payload->>'reference');
 if decision_value='assigned' or p_payload ? 'project_id' or p_payload ? 'accounting_cost' then raise exception 'Assignment disabled' using errcode='42501'; end if;
 if decision_value is null or decision_value not in ('observed','returned') or coalesce(length(ref_value),0) not between 1 and 500 then raise exception 'Review reference required' using errcode='22023'; end if;
 if document_value is not null or digest_value is not null then
   if not exists(select 1 from public.project_control_budget_documents_v1(p_org) d where d.id=document_value and d.sha256=digest_value) then raise exception 'Invalid review evidence' using errcode='22023'; end if;
 end if;
 insert into public.project_control_reconciliation_reviews(organization_id,source_kind,record_key,line_key,revision,source_fingerprint,source_snapshot,decision,source_document_id,source_sha256,review_reference,reviewed_by)
 values(p_org,p_kind,p_record,p_line,coalesce(old.revision,0)+1,md5(fact::text),fact,decision_value,document_value,digest_value,ref_value,p_actor)
 returning id into next_id;
 return next_id;
end $$;

revoke all on function public.project_control_recon_number_v1(text) from public,anon,authenticated,service_role;
revoke all on function public.project_control_recon_rut_v1(text) from public,anon,authenticated,service_role;
revoke all on function public.project_control_recon_candidates_v1(uuid,date,uuid) from public,anon,authenticated,service_role;
revoke all on function public.project_control_recon_order_v1(uuid,uuid,date) from public,anon,authenticated,service_role;
revoke all on function public.project_control_recon_invoice_v1(uuid,uuid,date) from public,anon,authenticated,service_role;
revoke all on function public.project_control_recon_rows_v1(uuid,date,text,text) from public,anon,authenticated,service_role;
revoke all on function public.project_control_recon_workspace_v1(uuid,uuid,date,text,uuid,text,integer,integer) from public,anon,authenticated;
revoke all on function public.project_control_recon_review_v1(uuid,uuid,date,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.project_control_recon_workspace_v1(uuid,uuid,date,text,uuid,text,integer,integer) to service_role;
grant execute on function public.project_control_recon_review_v1(uuid,uuid,date,text,text,text,jsonb) to service_role;
