import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import process from 'node:process';
import pg from 'pg';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
const connect=database=>new pg.Client({host:process.env.PGHOST,port:Number(process.env.PGPORT),user:process.env.PGUSER,database,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000});
const reject=(promise,code)=>assert.rejects(promise,error=>error.code===code);

test('disposable PostgreSQL: project/month preliminary close is evidenced, scope-safe, immutable and cannot officially close',async()=>{
  assert.equal(process.env.MOTIL_AVAILABILITY_TEST_MODE,'ephemeral-local');
  assert.match(process.env.PGHOST??'',/^\/tmp\/motil-availability-ci\.[A-Za-z0-9]+\/socket$/);
  assert.equal(process.env.PGDATABASE,'postgres');
  const root=connect('postgres'),db=connect('motil_monthly_ci');
  await root.connect();
  try{
    assert.equal((await root.query('select inet_server_addr() is null local')).rows[0].local,true);
    await root.query('create database motil_monthly_ci');
    await db.connect();
    await db.query(`
      create schema canonical; create schema storage;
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
    `);
    await db.query(await read('supabase/migrations/20261125150000_project_control_foundation.sql'));
    await db.query(await read('supabase/migrations/20261218110000_project_control_budget_workspace.sql'));
    await db.query(await read('supabase/migrations/20261218121000_project_control_monthly_preliminary_close.sql'));
    // Only the disposable fixture fixes its clock, allowing Jan/Feb 2027 validation regardless of runner date.
    await db.query("create or replace function public.project_control_monthly_clock_v1() returns timestamptz language sql stable set search_path='' as $$ select '2027-03-10T12:00:00Z'::timestamptz $$");
    const [org,other,finance,engineering,legal,readOnly,outside,fc,ec,lc,rc,project,project2,foreignProject,center,v1,v2,line1,line2,contract,c1,c2,cFeb,cOther]=Array.from({length:24},(_,i)=>uid(i+1));
    const docs={book:uid(30),approval1:uid(31),approval2:uid(32),accounting:uid(33),commitments:uid(34),progress:uid(35),legal:uid(36),foreign:uid(37),missing:uid(38)};
    const sha={book:'a'.repeat(64),approval1:'b'.repeat(64),approval2:'c'.repeat(64),accounting:'d'.repeat(64),commitments:'e'.repeat(64),progress:'f'.repeat(64),legal:'0'.repeat(64),foreign:'1'.repeat(64),missing:'2'.repeat(64)};
    await db.query('insert into public.organizations values($1),($2)',[org,other]);
    await db.query("insert into public.cargos values($1,'Gerente de Finanzas'),($2,'JEFE INGENIERIA Y PROYECTOS'),($3,'Responsable de Legal'),($4,'Gerente de Finanzas')",[fc,ec,lc,rc]);
    await db.query("insert into public.role_matrix values($1,'fin_finanzas','ED'),($2,'prod_topografia','ED'),($3,'legal_contratos','ED'),($4,'fin_finanzas','LEC')",[fc,ec,lc,rc]);
    await db.query("insert into public.profiles values($1,$6,$7,'active'),($2,$6,$8,'active'),($3,$6,$9,'active'),($4,$6,$10,'active'),($5,$11,$7,'active')",[finance,engineering,legal,readOnly,outside,org,fc,ec,lc,rc,other]);
    await db.query("insert into public.engineering_project_intake_v1 values($1,$4,'Proyecto fixture','draft',null),($2,$4,'Proyecto compartido','draft',null),($3,$5,'Proyecto ajeno','draft',null)",[project,project2,foreignProject,org,other]);
    await db.query("insert into canonical.cost_centers values($1,$2,'001','Centro fixture',true,'valid')",[center,org]);
    await db.query("insert into public.contracts values($1,$2)",[contract,org]);
    await db.query("insert into public.project_control_contract_links(organization_id,project_id,contract_id,source_reference,created_by) values($1,$2,$3,'Contrato fixture',$4)",[org,project,contract,legal]);
    for(const [key,id] of Object.entries(docs)){
      const area=key==='progress'?'ingenieria':key==='legal'?'legal-contratos':'finanzas';
      await db.query("insert into public.document_intake_items(id,organization_id,storage_bucket,storage_path,area,status,original_name,sha256,file_size_bytes) values($1,$2,'document-intake',$3,$4,'classified',$3,$5,100)",[id,key==='foreign'?other:org,key,area,sha[key]]);
      if(key!=='missing')await db.query("insert into storage.objects values('document-intake',$1)",[key]);
    }
    // Synthetic past approvals, including an effective future revision relative to the January close.
    await db.query(`insert into public.project_control_budget_versions(id,organization_id,fiscal_year,version,status,source_reference,created_by,approved_by,approved_at,source_file_name,source_sha256,source_document_id,approval_authority,approval_document_id,approval_reference,approval_decision_date,approval_evidence_sha256)
    values($1,$3,2027,1,'superseded','fixture',$4,$4,'2026-12-10','fixture.xlsx',$5,$6,'gerencia',$7,'Acta A','2026-12-01',$8),
    ($2,$3,2027,2,'approved','fixture',$4,$4,'2027-02-16','fixture.xlsx',$5,$6,'directorio',$9,'Acta B','2027-02-15',$10)`,[v1,v2,org,finance,sha.book,docs.book,docs.approval1,sha.approval1,docs.approval2,sha.approval2]);
    await db.query("insert into public.project_control_budget_lines(id,organization_id,budget_version_id,cost_center_id,annual_amount_clp,source_reference) values($1,$3,$4,$6,2000,'Fixture V1'),($2,$3,$5,$6,3000,'Fixture V2')",[line1,line2,org,v1,v2,center]);
    await db.query("insert into public.project_control_allocations(organization_id,project_id,budget_line_id,allocated_clp,source_reference,created_by) values($1,$2,$4,1000,'Fixture proyecto',$6),($1,$3,$4,1000,'Fixture compartido',$6),($1,$2,$5,2000,'Fixture proyecto V2',$6)",[org,project,project2,line1,line2,finance]);
    await db.query(`insert into public.canonical_clp_cost_ledger values
     ($1,'asset-1','2027-01-15','CANONICAL','actual_cost','recognized','canonical.asset_costs','001',100,'CLP'),
     ($1,'oc-1','2027-01-15','CANONICAL','purchase_commitment','committed','canonical.purchase_order_lines','001',500,'CLP'),
     ($1,'future','2027-02-15','CANONICAL','actual_cost','recognized','canonical.asset_costs','001',900,'CLP'),
     ($2,'foreign','2027-01-15','CANONICAL','actual_cost','recognized','canonical.asset_costs','001',999,'CLP')`,[org,other]);
    await db.query('set role service_role');
    const january='2027-01-01',february='2027-02-01',future='2027-04-01';
    const ws=(actor=finance,month=january,p=project,close=null)=>db.query('select public.project_control_monthly_workspace_v1($1,$2,$3,$4,$5) data',[org,actor,month,p,close]).then(r=>r.rows[0].data);
    const mutate=(actor,action,payload,month=january,p=project)=>db.query('select public.project_control_monthly_mutate_v1($1,$2,$3,$4,$5,$6) id',[org,actor,month,p,action,payload]).then(r=>r.rows[0].id);
    const create=(id,base=null)=>({request_id:id,base_close_id:base});
    const financeInput=(monthCost='300',ytd='300',open='200')=>({actual_month_clp:monthCost,actual_ytd_clp:ytd,open_commitments_clp:open,accounting_document_id:docs.accounting,accounting_sha256:sha.accounting,accounting_reference:'Proyecto y período fixture, fila 2',commitment_document_id:docs.commitments,commitment_sha256:sha.commitments,commitment_reference:'OC abiertas fixture, página 1',bridge_reference:'',no_overlap_confirmed:true});
    let s=await ws();
    assert.equal(s.detail.budget.version,1);assert.equal(s.detail.annual_allocated_clp,'1000');assert.equal(s.detail.finance,null);assert.equal(s.detail.annual_less_actual_ytd_clp,null);
    assert.equal(s.detail.allocations[0].other_projects,1);
    assert.equal(s.detail.center_evidence.find(e=>e.event_type==='actual_cost').amount_clp,'100');
    assert.equal(s.detail.center_evidence.find(e=>e.event_type==='purchase_commitment').amount_clp,'500');
    assert.equal((await ws(finance,february)).detail.budget.version,2);
    assert.equal((await ws(readOnly)).can_edit,false);
    assert.equal((await ws(engineering)).documents.length,1);
    await reject(ws(outside),'42501');
    await reject(ws(finance,january,foreignProject),'22023');
    await reject(mutate(readOnly,'start',create(c1)),'42501');
    await reject(mutate(engineering,'start',create(c1)),'42501');
    assert.equal(await mutate(finance,'start',create(c1)),c1);
    s=await ws();
    assert.equal(s.selected.status,'draft');assert.equal(s.detail.finance,null);
    const base={close_id:c1,edit_token:s.selected.edit_token};
    await reject(mutate(finance,'submit',{...base,expected_digest:s.live_digest}),'22023');
    await reject(mutate(finance,'finance',{...base,finance:financeInput('300','301')}),'22023');
    await reject(mutate(finance,'finance',{...base,finance:{...financeInput(),no_overlap_confirmed:false}}),'22023');
    await reject(mutate(finance,'finance',{...base,finance:{...financeInput(),accounting_document_id:docs.foreign,accounting_sha256:sha.foreign}}),'22023');
    await reject(mutate(engineering,'finance',{...base,finance:financeInput()}),'42501');
    assert.equal(await mutate(finance,'finance',{...base,finance:financeInput()}),c1);
    await reject(mutate(finance,'finance',{...base,finance:financeInput()}),'55000');
    s=await ws();
    assert.equal(s.detail.annual_less_actual_ytd_clp,'700');assert.equal(s.detail.annual_less_ytd_and_open_clp,'500');
    const progress={close_id:c1,edit_token:s.selected.edit_token,progress_pct:'35.50',observed_on:'2027-01-29',reference:'Medición fixture',document_id:docs.progress,document_sha256:sha.progress};
    await reject(mutate(finance,'progress',progress),'42501');
    await reject(mutate(engineering,'progress',{...progress,progress_pct:'101'}),'22023');
    await reject(mutate(engineering,'progress',{...progress,observed_on:'2027-02-01'}),'22023');
    assert.equal(await mutate(engineering,'progress',progress),c1);
    s=await ws();
    assert.equal(s.detail.progress.physical_progress_pct,35.5);
    await reject(mutate(finance,'submit',{close_id:c1,edit_token:s.selected.edit_token,expected_digest:'0'.repeat(32)}),'55000');
    assert.equal(await mutate(finance,'submit',{close_id:c1,edit_token:s.selected.edit_token,expected_digest:s.live_digest}),c1);
    s=await ws();assert.equal(s.selected.status,'review');const frozen=s.detail;
    await reject(mutate(engineering,'progress',{...progress,edit_token:s.selected.edit_token}),'55000');
    const review=(key,decision='accepted')=>({close_id:c1,snapshot_digest:s.selected.snapshot_digest,decision,reference:'Conformidad fixture',document_id:docs[key],document_sha256:sha[key]});
    await reject(mutate(legal,'review',review('accounting')),'22023');
    await reject(mutate(legal,'review',{...review('legal'),snapshot_digest:'0'.repeat(32)}),'55000');
    assert.equal(await mutate(engineering,'review',review('progress')),c1);
    await reject(mutate(engineering,'review',review('progress')),'55000');
    assert.equal(await mutate(legal,'review',review('legal')),c1);
    assert.equal((await ws()).selected.status,'review');
    assert.equal(await mutate(finance,'review',review('accounting')),c1);
    s=await ws();assert.equal(s.selected.status,'preliminary');assert.equal(s.reviews.length,3);assert.equal(s.official_close_enabled,false);assert.deepEqual(s.detail,frozen);
    await reject(mutate(finance,'close',{close_id:c1}),'42501');
    await reject(db.query("update public.project_control_monthly_closes set status='closed' where id=$1",[c1]),'42501');
    assert.equal(await mutate(finance,'start',create(c2,c1)),c2);
    s=await ws();assert.equal(s.selected.revision,2);assert.equal(s.detail.finance,null);assert.equal(s.detail.progress,null);
    assert.deepEqual((await ws(finance,january,project,c1)).detail,frozen);
    assert.equal(await mutate(finance,'start',create(cFeb),february),cFeb);
    let feb=await ws(finance,february);assert.equal(feb.detail.prior_ytd_clp,'300');
    assert.equal(await mutate(finance,'finance',{close_id:cFeb,edit_token:feb.selected.edit_token,finance:financeInput('100','450','50')},february),cFeb);
    feb=await ws(finance,february);assert.equal(feb.detail.ytd_bridge_gap_clp,'50');
    assert.equal(await mutate(finance,'start',create(cOther),future,project2),cOther);
    const later=await ws(finance,future,project2);assert.equal(later.month_ended,false);
    await reject(mutate(finance,'finance',{close_id:cOther,edit_token:later.selected.edit_token,finance:financeInput()},future,project2),'22023');
    await db.query('reset role');
    await reject(db.query("update public.project_control_monthly_closes set status='closed',preliminary_at=null where id=$1",[c1]),'23514');
    await db.query('set role authenticated');
    await reject(ws(),'42501');
  } finally{
    await db.end();
    await root.query('drop database if exists motil_monthly_ci with (force)');
    await root.end();
  }
});
