import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {readGerenciaProjectCoverage} from '../lib/project-control/gerencia-evidence-coverage.mjs';

const org='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const manager='00000000-0000-4000-8000-000000000101';
const admin='00000000-0000-4000-8000-000000000102';
const wrong='00000000-0000-4000-8000-000000000103';
const revoked='00000000-0000-4000-8000-000000000104';
const checked='2026-12-18T02:00:00Z'; // 17 December in Chile
const migration=readFileSync('supabase/migrations/20261218214000_motil_gerencia_project_evidence_summary.sql','utf8');
const fixture=id=>'00000000-0000-4000-8000-'+String(id).padStart(12,'0');

test('server ranks latest per project with full history and returns only four authorized counts',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role service_role bypassrls; create role anon; create role authenticated;
      create table public.organizations(id uuid primary key);
      create table public.cargos(id uuid primary key,name text not null);
      create table public.profiles(id uuid primary key,organization_id uuid,cargo_id uuid,status text);
      create table public.engineering_project_intake_v1(id uuid primary key,organization_id uuid,project_name text);
      create table public.project_control_progress(id uuid primary key, organization_id uuid,project_id uuid,observed_on date,
        recorded_at timestamptz,source_reference text,source_document_id uuid,source_sha256 text,physical_progress_pct numeric);
      create table public.document_intake_items(id uuid primary key, organization_id uuid,area text,storage_bucket text,status text,sha256 text,original_name text);
      grant select on all tables in schema public to service_role;
      insert into public.organizations values ('${org}'),('${other}');
      insert into public.cargos values ('${fixture(11)}',' GERÉNTA   GENERAL '),('${fixture(12)}','Todos los cargos');
      insert into public.profiles values
       ('${manager}','${org}','${fixture(11)}','active'),
       ('${admin}','${org}','${fixture(12)}','active'),
       ('${wrong}','${other}','${fixture(11)}','active'),
       ('${revoked}','${org}','${fixture(11)}','inactive');
    `);
    await db.exec(migration);

    async function as(role,sql){
      await db.exec('set role '+role);
      try{return await db.query(sql);} finally{await db.exec('reset role');}
    }
    const summary=async (actor=manager,tenant=org)=>(await as('service_role',`select public.motil_gerencia_project_evidence_summary_v1('${tenant}','${actor}') as coverage`)).rows[0]?.coverage;
    await assert.rejects(summary(),/not enabled/);
    await assert.rejects(as('authenticated',`select public.motil_gerencia_project_evidence_summary_v1('${org}','${manager}')`),/permission denied/);
    await assert.rejects(as('anon','select * from public.motil_gerencia_project_evidence_grants_v1'),/permission denied/);
    await assert.rejects(as('service_role',`insert into public.motil_gerencia_project_evidence_grants_v1(organization_id,profile_id) values ('${org}','${manager}')`),/permission denied/);
    await db.exec(`
       insert into public.motil_gerencia_project_evidence_grants_v1(organization_id,profile_id)
       values ('${org}','${manager}'),('${org}','${admin}'),('${org}','${wrong}'),('${org}','${revoked}');
    `);
    await assert.rejects(summary(admin),/not enabled/);
    await assert.rejects(summary(wrong),/not enabled/);
    await assert.rejects(summary(revoked),/not enabled/);
    await assert.rejects(summary(manager,other),/not enabled/);
    const zero=await summary();
    assert.equal(zero.total,0);
    assert.deepEqual(zero.counts,{documented:0,reference:0,review:0,missing:0});

    await db.exec(`
      insert into public.engineering_project_intake_v1 values
       ('${fixture(20)}','${org}','Proyecto vigente 1'),('${fixture(21)}','${org}','Proyecto vigente 2'),
       ('${fixture(22)}','${org}','Proyecto vigente 3'),('${fixture(23)}','${org}','Proyecto vigente 4'),
       ('${fixture(24)}','${org}','UAT-proyecto'),('${fixture(25)}','${other}','Otro cliente');
      insert into public.document_intake_items values
       ('${fixture(30)}','${org}','ingenieria','document-intake','linked',repeat('a',64),'Acta de inspección'),
       ('${fixture(31)}','${other}','ingenieria','document-intake','linked',repeat('a',64),'Otro cliente');
      insert into public.project_control_progress
       select ('00000000-0000-4000-8000-'||lpad((g+5000)::text,12,'0'))::uuid,
       '${org}','${fixture(20)}','2020-01-01',current_timestamp,'Observación antigua',null,null,88
       from generate_series(1,1600) g;
      insert into public.project_control_progress values
       ('${fixture(200)}','${org}','${fixture(20)}','2020-02-01','2020-02-02','Informe confirmado','${fixture(30)}',repeat('a',64),0),
       ('${fixture(201)}','${org}','${fixture(20)}','2020-03-01','2020-03-02','UAT: avance de laboratorio',null,null,100),
       ('${fixture(202)}','${org}','${fixture(21)}','2020-02-01','2020-02-02','Apunte operativo',null,null,75),
       ('${fixture(203)}','${org}','${fixture(22)}','2020-02-01','2020-02-02','Respaldo anterior','${fixture(30)}',repeat('a',64),20),
       ('${fixture(204)}','${org}','${fixture(22)}','2020-02-02','2020-02-03','Respaldo vigente','${fixture(31)}',repeat('a',64),30),
       ('${fixture(205)}','${other}','${fixture(23)}','2020-02-01','2020-02-02','Cruce inválido','${fixture(30)}',repeat('a',64),100),
       ('${fixture(206)}','${org}','${fixture(23)}',(current_timestamp at time zone 'America/Santiago')::date+1,current_timestamp,'Fecha futura',null,null,10);
    `);
    const coverage=await summary();
    assert.equal(coverage.total,4);
    assert.deepEqual(coverage.counts,{documented:1,reference:1,review:1,missing:1});
    assert.deepEqual(Object.keys(coverage).sort(),['counts','cut','generatedAt','source','total']);
    assert.doesNotMatch(JSON.stringify(coverage),/project_id|sha256|porcentaje|Acta|cliente|20%/);

    await db.exec(`update public.motil_gerencia_project_evidence_grants_v1
       set approved_at=current_timestamp-interval '2 days', expires_at=current_timestamp-interval '1 day'
       where profile_id='${manager}'`);
    await assert.rejects(summary(),/not enabled/);
  }finally{await db.close();}
});

test('payload validation is exact, date-aware and strips unknown row fields',()=>{
  const snap={source:'motil_project_evidence_coverage',cut:'2026-12-17',generatedAt:checked,total:4,
    counts:{documented:1,reference:1,review:1,missing:1},rows:[{filename:'never forward'}]};
  const now=Date.parse(checked);
  assert.deepEqual(readGerenciaProjectCoverage(snap,now)?.entries.map(x=>x.count),[1,1,1,1]);
  assert.equal(Object.hasOwn(readGerenciaProjectCoverage(snap,now),'rows'),false);
  for(const patch of [{total:0},{generatedAt:null},{cut:'2026-12-18'},{counts:{documented:4}},{total:'4'}])
    assert.equal(readGerenciaProjectCoverage({...snap,...patch},now),null);
  assert.equal(readGerenciaProjectCoverage(snap,now+610_000),null);
});

test('only the authenticated executive view requests aggregate; RPC scope is not a request argument',()=>{
  const route=readFileSync('app/api/gerencia/project-evidence-coverage/route.ts','utf8');
  assert.match(route,/isGeneralManagerCargo\(profile.cargoName\)/);
  assert.match(route,/p_org:context.organizationId,p_actor:context.userId/);
  assert.match(route,/42501/);
  assert.doesNotMatch(route,/searchParams|export async function (POST|PATCH|DELETE)/);
  assert.match(readFileSync('components/dashboard/general-management-home.tsx','utf8'),/mode==='general_manager'&&<GerenciaProjectEvidenceCoverage/);
});
