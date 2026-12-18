import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import process from 'node:process';
import pg from 'pg';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const connect=database=>new pg.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:process.env.PGUSER,database,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000});
const reject=(promise,code)=>assert.rejects(promise,error=>error.code===code);

test('isolated PostgreSQL: native source matching, duplicate prevention, non-authoritative proposals and immutable exceptions',async()=>{
  assert.equal(process.env.MOTIL_AVAILABILITY_TEST_MODE,'ephemeral-local');
  assert.match(process.env.PGHOST??'',/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/);
  assert.equal(process.env.PGDATABASE,'postgres');
  const root=connect('postgres'),db=connect('motil_recon_ci');
  await root.connect();
  try{
    assert.equal((await root.query('select inet_server_addr() is null local')).rows[0].local,true);
    await root.query('create database motil_recon_ci');
    await db.connect();
    await db.query(`
      create schema canonical; create schema storage; create schema integration;
      create table public.organizations(id uuid primary key);
      create table public.cargos(id uuid primary key,name text);
      create table public.profiles(id uuid primary key,organization_id uuid,cargo_id uuid,status text);
      create table public.role_matrix(cargo_id uuid,module_key text,access_level text);
      create table canonical.cost_centers(id uuid primary key,organization_id uuid,cost_center_code text,name text,is_active boolean,validation_status text);
      create table public.engineering_project_intake_v1(id uuid primary key,organization_id uuid,project_name text,status text,target_date date);
      create table public.contracts(id uuid primary key,organization_id uuid);
      create table public.document_intake_items(id uuid primary key,organization_id uuid,storage_bucket text,storage_path text,area text,status text,original_name text,sha256 text,file_size_bytes bigint,created_at timestamptz default now());
      create table storage.objects(bucket_id text,name text);
      create table public.canonical_clp_cost_ledger(organization_id uuid,event_id text,event_at timestamptz,origin text,event_type text,recognition_status text,source_table text,cost_center_code text,amount numeric,currency text);
      create table integration.laudus_accounting_entries(id uuid primary key,organization_id uuid,source_id uuid,external_id text,entry_number text,entry_date timestamptz,payload_hash text,source_payload jsonb);
      create table integration.laudus_cost_centers(id uuid primary key,organization_id uuid,source_id uuid,external_id text,canonical_cost_center_id uuid,reconciliation_status text,discontinued boolean);
      create table integration.laudus_purchase_orders(id uuid primary key,organization_id uuid,source_id uuid,external_id text,supplier_external_id text,supplier_name text,issued_date timestamptz,canonical_purchase_order_id uuid,payload_hash text,order_number text,currency text,net_amount numeric,total_amount numeric,supplier_tax_id text);
      create table integration.laudus_purchase_order_lines(id uuid primary key,organization_id uuid,source_id uuid,purchase_order_external_id text,line_external_key text,product_external_id text,quantity numeric,unit_price numeric,line_total numeric);
      create table integration.laudus_purchase_invoices(id uuid primary key,organization_id uuid,source_id uuid,external_id text,laudus_purchase_invoice_id bigint,doc_number text,supplier_external_id text,supplier_name text,issued_date timestamptz,net_amount numeric,total_amount numeric,currency text,payload_hash text,supplier_tax_id text);
      create table integration.laudus_purchase_invoice_lines(id uuid primary key,organization_id uuid,source_id uuid,invoice_external_id text,line_external_key text,product_external_id text,quantity numeric,unit_price numeric,line_total numeric);
      create table integration.laudus_purchase_invoice_item_traces(id uuid primary key,organization_id uuid,source_id uuid,invoice_external_id text,laudus_purchase_invoice_id bigint,invoice_item_id bigint,trace_id bigint,origin_step text,origin_id bigint,origin_doc_number bigint);
      create table integration.laudus_purchase_invoice_trace_sync(organization_id uuid,invoice_external_id text,laudus_purchase_invoice_id bigint,status text,trace_count integer);
      create table canonical.purchase_orders(id uuid primary key,organization_id uuid,order_number text,order_date date,supplier_tax_id text,currency text,net_amount numeric,total_amount numeric,cost_center_code text,validation_status text);
      create table canonical.purchase_order_lines(id bigint primary key,organization_id uuid,purchase_order_id uuid,cost_center_code text,validation_status text,net_amount numeric);
      create table canonical.asset_costs(id bigint primary key,organization_id uuid,transaction_date date,document_number text,currency text,total_cost numeric,asset_code text,source_hash text,source_file text,source_sheet text,source_row integer,validation_status text,cost_center_code text);
    `);
    await db.query(await read('supabase/migrations/20261125150000_project_control_foundation.sql'));
    await db.query(await read('supabase/migrations/20261218110000_project_control_budget_workspace.sql'));
    await db.query(await read('supabase/migrations/20261218133000_project_control_laudus_reconciliation.sql'));
    const [org,other,finance,readonly,outside,fc,rc,project,foreignProject,center,source,source2,doc,order,canonicalOrder,invoice,badInvoice,duplicateInvoice,journal,missing,broken,unapproved,duplicated]=Array.from({length:23},(_,i)=>uid(i+1));
    const sha='a'.repeat(64);
    await db.query('insert into public.organizations values($1),($2)',[org,other]);
    await db.query("insert into public.cargos values($1,'Gerente de Finanzas'),($2,'Gerente de Finanzas')",[fc,rc]);
    await db.query("insert into public.role_matrix values($1,'fin_finanzas','ED'),($2,'fin_finanzas','LEC')",[fc,rc]);
    await db.query("insert into public.profiles values($1,$4,$6,'active'),($2,$4,$7,'active'),($3,$5,$6,'active')",[finance,readonly,outside,org,other,fc,rc]);
    await db.query("insert into public.engineering_project_intake_v1 values($1,$3,'Proyecto fixture','draft',null),($2,$4,'Ajeno','draft',null)",[project,foreignProject,org,other]);
    await db.query("insert into canonical.cost_centers values($1,$2,'001','Centro fixture',true,'valid')",[center,org]);
    await db.query("insert into public.document_intake_items(id,organization_id,storage_bucket,storage_path,area,status,original_name,sha256,file_size_bytes) values($1,$2,'document-intake','evidence','finanzas','classified','fixture.pdf',$3,100)",[doc,org,sha]);
    await db.query("insert into storage.objects values('document-intake','evidence')");
    await db.query("insert into integration.laudus_cost_centers values($1,$2,$3,'C1',$4,'matched',false)",[uid(40),org,source,center]);
    const lines=[{lineId:1,account:{accountNumber:'4001',name:'Costo candidato'},costCenter:{costCenterId:'C1'},currencyCode:'CLP',debit:250,credit:0},{lineId:2,account:{accountNumber:'2001'},costCenter:null,currencyCode:'CLP',debit:0,credit:250}];
    for(const [id,n,payload,s] of [[journal,'J1',{approved:true,lines},source],[missing,'J2',{approved:true,lines_lineId:1},source],[broken,'J3',{approved:true,lines:[lines[0],{...lines[1],lineId:1}]},source],[unapproved,'J4',{approved:false,lines},source],[duplicated,'J1',{approved:true,lines},source2]]){
      // The duplicate is added later to test review invalidation.
      if(id===duplicated)continue;
      await db.query("insert into integration.laudus_accounting_entries values($1,$2,$3,$4,$4,'2025-11-15T12:00:00Z','sourcehash',$5)",[id,org,s,n,payload]);
    }
    await db.query("insert into canonical.purchase_orders values($1,$2,'100','2025-11-05','12345678-5','CLP',100,119,'001','valid')",[canonicalOrder,org]);
    await db.query("insert into canonical.purchase_order_lines values(1,$1,$2,'001','valid',100)",[org,canonicalOrder]);
    await db.query("insert into integration.laudus_purchase_orders values($1,$2,$3,'O1','S1','Proveedor','2025-11-05T12:00:00Z',null,'sourcehash','100','CLP',100,119,'12.345.678-5')",[order,org,source]);
    await db.query("insert into integration.laudus_purchase_order_lines values($1,$2,$3,'O1','992','P1',2,50,100)",[uid(41),org,source]);
    for(const [id,ext,n,folio,origin,product] of [[invoice,'I1',101,'200',992,'P1'],[badInvoice,'I2',102,'201',992,'P2'],[duplicateInvoice,'I3',103,'202',998,'P1'],[uid(52),'I4',104,'202',998,'P1']]){
      await db.query("insert into integration.laudus_purchase_invoices values($1,$2,$3,$4,$5,$6,'S1','Proveedor','2025-11-20T12:00:00Z',50,59.5,'CLP','sourcehash','12345678-5')",[id,org,source,ext,n,folio]);
      await db.query("insert into integration.laudus_purchase_invoice_lines values($1,$2,$3,$4,$5,$6,1,50,50)",[uid(n+200),org,source,ext,String(n+1000),product]);
      await db.query("insert into integration.laudus_purchase_invoice_item_traces values($1,$2,$3,$4,$5,$6,$7,'2',$8,100)",[uid(n+400),org,source,ext,n,n+1000,n+2000,origin]);
      await db.query("insert into integration.laudus_purchase_invoice_trace_sync values($1,$2,$3,'complete',1)",[org,ext,n]);
    }
    await db.query("insert into canonical.asset_costs values(1,$1,'2025-11-15','200','CLP',100,'A','asset-hash','file','sheet',1,'valid',null)",[org]);
    // A budget candidate is tested separately for a future fiscal year; no synthetic source dates are presented as current.
    await db.query(`insert into public.project_control_budget_versions(id,organization_id,fiscal_year,version,status,source_reference,created_by,approved_by,approved_at,source_file_name,source_sha256,source_document_id,approval_authority,approval_document_id,approval_reference,approval_decision_date,approval_evidence_sha256)
      values($1,$2,2027,1,'approved','fixture',$3,$3,'2025-11-15','fixture.xlsx',$4,$5,'gerencia',$5,'Acta fixture','2025-11-15',$4)`,[uid(60),org,finance,sha,doc]);
    await db.query("insert into public.project_control_budget_lines(id,organization_id,budget_version_id,cost_center_id,annual_amount_clp,source_reference) values($1,$2,$3,$4,1000,'Fixture')",[uid(61),org,uid(60),center]);
    await db.query("insert into public.project_control_allocations(organization_id,project_id,budget_line_id,allocated_clp,source_reference,created_by) values($1,$2,$3,1000,'Fixture',$4)",[org,project,uid(61),finance]);
    const candidate=(await db.query("select public.project_control_recon_candidates_v1($1,'2027-01-01',$2) c",[org,center])).rows[0].c;
    assert.equal(candidate.projects[0].id,project);
    await db.query('set role service_role');
    const ws=(k='accounting',actor=finance,p=null,filter='all')=>db.query("select public.project_control_recon_workspace_v1($1,$2,'2025-11-01',$3,$4,$5,0,50) data",[org,actor,k,p,filter]).then(r=>r.rows[0].data);
    const revise=(row,payload,actor=finance,k='accounting')=>db.query("select public.project_control_recon_review_v1($1,$2,'2025-11-01',$3,$4,$5,$6) id",[org,actor,k,row.record_key,row.line_key,payload]).then(r=>r.rows[0].id);
    let s=await ws();
    assert.equal(s.assignment_enabled,false);assert.equal(s.official_close_enabled,false);assert.equal(s.accounting_connected,false);
    const row=s.rows.find(r=>r.record_key===journal&&r.line_key==='1');
    assert.equal(row.status,'journal_line_consistent');assert.equal(row.source_total,'250');
    assert.equal(row.candidate.projects.length,0);assert.equal(s.rows.find(r=>r.record_key===missing).status,'journal_detail_missing');
    assert.ok(s.rows.filter(r=>r.record_key===broken).every(r=>r.status==='journal_conflict'));
    assert.ok(s.rows.filter(r=>r.record_key===unapproved).every(r=>r.status==='journal_not_approved'));
    assert.equal((await ws('accounting',readonly)).can_edit,false);
    await reject(ws('accounting',outside),'42501');await reject(ws('accounting',finance,foreignProject),'22023');
    const evidence={fingerprint:row.fingerprint,expected_review_id:null,decision:'observed',reference:'Revisar clasificación y centro',document_id:doc,document_sha256:sha};
    await reject(revise(row,{...evidence,decision:'assigned'},finance),'42501');
    await reject(revise(row,{...evidence,project_id:project},finance),'42501');
    await reject(revise(row,evidence,readonly),'42501');await reject(revise(row,{...evidence,document_sha256:'b'.repeat(64)}),'22023');
    const review=await revise(row,evidence);assert.ok(review);
    await reject(revise(row,evidence),'55000');
    s=await ws();assert.equal(s.rows.find(r=>r.record_key===journal&&r.line_key==='1').review_state,'observed');
    await reject(db.query("update public.project_control_reconciliation_reviews set review_reference='x'"),'42501');
    const orders=await ws('order');assert.equal(orders.rows[0].status,'document_consistent');assert.equal(orders.rows[0].financial_amount_authoritative,false);
    const invoices=await ws('invoice');assert.equal(invoices.rows.find(r=>r.record_key===invoice).status,'document_consistent');
    assert.equal(invoices.rows.find(r=>r.record_key===badInvoice).status,'trace_incomplete');
    assert.equal(invoices.rows.find(r=>r.record_key===duplicateInvoice).status,'duplicate_identity');
    assert.equal((await ws('asset_cost')).rows[0].eligible,false);
    await db.query('reset role');
    await db.query("insert into integration.laudus_purchase_invoices values($1,$2,$3,'I5',105,'203','S1','Proveedor','2025-11-21T12:00:00Z',100,119,'CLP','sourcehash','12345678-5')",[uid(53),org,source]);
    await db.query("insert into integration.laudus_purchase_invoice_lines values($1,$2,$3,'I5','1105','P1',2,50,100)",[uid(54),org,source]);
    await db.query("insert into integration.laudus_purchase_invoice_item_traces values($1,$2,$3,'I5',105,1105,2105,'2',992,100)",[uid(55),org,source]);
    await db.query("insert into integration.laudus_purchase_invoice_trace_sync values($1,'I5',105,'complete',1)",[org]);
    await db.query('set role service_role');
    const excessive=(await ws('invoice')).rows.find(r=>r.record_key===invoice);
    assert.equal(excessive.status,'trace_over_quantity');assert.equal(excessive.eligible,false);
    await db.query('reset role');
    await db.query("insert into integration.laudus_accounting_entries values($1,$2,$3,'J1','J1','2025-11-15T12:00:00Z','sourcehash',$4)",[duplicated,org,source2,{approved:true,lines}]);
    await db.query('set role service_role');
    const stale=(await ws()).rows.find(r=>r.record_key===journal&&r.line_key==='1');
    assert.equal(stale.status,'duplicate_identity');assert.equal(stale.review_state,'stale');assert.equal(stale.source_total,null);
    await reject(revise(row,{...evidence,expected_review_id:review}),'55000');
    assert.equal(await db.query("select count(*)::int n from public.project_control_reconciliation_reviews").then(r=>r.rows[0].n),1);
  }finally{
    await db.end().catch(()=>{});
    await root.query('drop database if exists motil_recon_ci with (force)').catch(()=>{});
    await root.end();
  }
});
