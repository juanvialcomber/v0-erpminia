import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const org = '11111111-1111-1111-1111-111111111111';
const other = '22222222-2222-2222-2222-222222222222';
const finance = '33333333-3333-3333-3333-333333333333';
const reader = '44444444-4444-4444-4444-444444444444';
const denied = '55555555-5555-5555-5555-555555555555';
const inactive = '66666666-6666-6666-6666-666666666666';
const cargo = '77777777-7777-7777-7777-777777777777';

test('workbook grants are organization scoped, active-user-only, read-only, and service-only', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.organizations(id uuid primary key);
      create table public.cargos(id uuid primary key,name text);
      create table public.profiles(id uuid primary key,organization_id uuid,cargo_id uuid,status text);
      create table public.role_matrix(cargo_id uuid,module_key text,access_level text);
      insert into public.organizations values ('${org}'),('${other}');
      insert into public.cargos values ('${cargo}','Gerente de Finanzas');
      insert into public.role_matrix values ('${cargo}','fin_finanzas','ED');
      insert into public.profiles values ('${finance}','${org}','${cargo}','active'),('${reader}','${org}',null,'active'),('${denied}','${org}',null,'active'),('${inactive}','${org}',null,'inactive');`);
    await db.exec(await readFile('supabase/migrations/20261221110315_budget_workbook_read_access.sql','utf8'));
    await db.exec(`insert into public.budget_workbook_read_grants(organization_id,profile_id) values ('${org}','${reader}'),('${org}','${inactive}')`);
    async function allowed(o,p) { return (await db.query('select public.budget_workbook_read_access_v1($1,$2) as allowed',[o,p])).rows[0].allowed; }
    assert.equal(await allowed(org,finance),true);
    assert.equal(await allowed(org,reader),true);
    assert.equal(await allowed(org,denied),false);
    assert.equal(await allowed(other,reader),false);
    assert.equal(await allowed(org,inactive),false);
    const perms = await db.query(`select has_function_privilege('authenticated','public.budget_workbook_read_access_v1(uuid,uuid)','execute') auth_execute,has_function_privilege('anon','public.budget_workbook_read_access_v1(uuid,uuid)','execute') anon_execute,has_table_privilege('authenticated','public.budget_workbook_read_grants','select') auth_select`);
    assert.deepEqual(perms.rows[0],{auth_execute:false,anon_execute:false,auth_select:false});
  } finally { await db.close(); }
});
