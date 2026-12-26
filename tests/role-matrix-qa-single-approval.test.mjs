import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const migration = await readFile(new URL('../supabase/migrations/20261203170000_reviewed_single_role_matrix_approval.sql', import.meta.url), 'utf8');
const qaScope = await readFile(new URL('../scripts/sql/provision-dedicated-qa-single-approval.sql', import.meta.url),'utf8');
const scopeMigration = await readFile(new URL('../supabase/migrations/20261203171000_preserve_unscoped_role_matrix_approval.sql', import.meta.url), 'utf8');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const [org,other,admin,worker,otherUser,cargo,adminCargo,otherAdmin] = Array.from({length:8},(_,i)=>id(i+1));
test('QA scope is independently opted in and cannot extend production or historical dual approval', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table organizations(id uuid primary key);
      create table cargos(id uuid primary key);
      create table profiles(id uuid primary key,organization_id uuid,cargo_id uuid,role text,status text);
      create table user_roles(user_id uuid,organization_id uuid,role text);
      create table role_matrix(cargo_id uuid,module_key text,access_level text,updated_at timestamptz,primary key(cargo_id,module_key));
      create table role_matrix_change_requests(
        id uuid primary key default gen_random_uuid(),organization_id uuid,cargo_id uuid,module_key text,requested_access_level text,operation text,reason text,
        requested_by uuid,requested_at timestamptz default now(),status text default 'pending_area_manager',area_manager_approved_by uuid,management_approved_by uuid,
        management_approval_bypassed_by uuid,applied_at timestamptz,updated_at timestamptz,rejected_by uuid,rejected_at timestamptz,rejection_reason text);
      insert into organizations values ('${org}'),('${other}');
      insert into cargos values ('${cargo}'),('${adminCargo}');
      insert into profiles values ('${admin}','${org}','${adminCargo}','superadmin','active'),
      ('${worker}','${org}','${cargo}','viewer','active'),('${otherAdmin}','${org}',null,'superadmin','active');
      insert into user_roles values ('${admin}','${org}','admin'),('${worker}','${org}','viewer'),('${otherAdmin}','${org}','admin');
      create function guard_role_matrix() returns trigger language plpgsql as $$
      begin if coalesce(current_setting('app.role_matrix_approved_change',true),'0')<>'1' then raise exception 'approved request required'; end if; return new; end $$;
      create trigger guard_role_matrix before insert or update on role_matrix for each row execute function guard_role_matrix();
    `);
    await db.exec(migration);
    await db.exec(scopeMigration);
    await db.exec(qaScope);
    const qa='27500a27-2557-4952-8bdb-332732b18103';
    const qaUser=id(50);
    await db.query('insert into cargos values($1)',[qa]);
    await db.query("insert into profiles values($1,$2,$3,'viewer','active')",[qaUser,org,qa]);
    await db.query("insert into user_roles values($1,$2,'viewer')",[qaUser,org]);
    const policy=(await db.query("insert into role_matrix_single_approval_policies(organization_id,approver_profile_id,allowed_modules,approval_reference,enabled) values($1,$2,array['prod_operaciones'],'production fixture',true) returning id",[org,admin])).rows[0].id;
    await db.query('insert into role_matrix_single_approval_cargos values($1,$2)',[cargo,org]);
    const request=async (mod,level='LEC',target=qa,actor=admin,tenant=org)=> {
      const r=await db.query("insert into role_matrix_change_requests(organization_id,cargo_id,module_key,requested_access_level,operation,reason,requested_by) values($1,$2,$3,$4,'upsert','fixture reason',$5) returning id,single_approver_id",[tenant,target,mod,level,actor]);
      return r.rows[0];
    };
    const decide=(actor,req,approved=true)=>db.query('select decide_single_role_matrix_change_as($1,$2,$3,$4,$5) as result',[actor,org,req,approved,approved?null:'rejected fixture']);
    const historical=await request('mant_operaciones');
    assert.equal(historical.single_approver_id,null);
    await db.query("insert into role_matrix_qa_single_approval_scope(cargo_id,organization_id,parent_policy_id,qa_profile_id,approval_reference,enabled) values($1,$2,$3,$4,'owner-approved QA fixture',true)",[qa,org,policy,qaUser]);
    assert.equal((await request('mant_operaciones','ED')).single_approver_id,null);
    assert.equal((await request('fin_finanzas')).single_approver_id,null);
    assert.equal((await request('prod_operaciones')).single_approver_id,null);
    assert.equal((await request('mant_operaciones','LEC',cargo)).single_approver_id,null);
    assert.equal((await request('mant_operaciones','LEC',qa,otherAdmin)).single_approver_id,null);
    assert.equal((await request('mant_operaciones','SR')).single_approver_id,null);
    await assert.rejects(request('mant_operaciones','LEC',qa,otherAdmin,other),/owned by another organization/);
    await assert.rejects(decide(admin,historical.id),/not available for single approval/);
    const operations=await request('mant_operaciones');
    const purchases=await request('fin_compras');
    assert.equal(operations.single_approver_id,admin);
    assert.equal(purchases.single_approver_id,admin);
    await assert.rejects(decide(otherAdmin,operations.id),/designated approval required/);
    await assert.rejects(db.query("insert into role_matrix(cargo_id,module_key,access_level) values($1,'mant_operaciones','LEC')",[qa]),/approved request required/);
    await assert.rejects(db.query("update role_matrix_change_requests set requested_access_level='ED' where id=$1",[operations.id]),/single approval/);
    assert.equal((await decide(admin,operations.id)).rows[0].result,'applied');
    await assert.rejects(decide(admin,operations.id),/not available for single approval/);
    await db.query('update role_matrix_qa_single_approval_scope set enabled=false where cargo_id=$1',[qa]);
    await assert.rejects(decide(admin,purchases.id),/QA single approval scope unavailable/);
    assert.equal((await request('fin_compras')).single_approver_id,null);
    await db.query('update role_matrix_qa_single_approval_scope set enabled=true where cargo_id=$1',[qa]);
    assert.equal((await decide(admin,purchases.id)).rows[0].result,'applied');
    const grants=(await db.query('select module_key,access_level from role_matrix where cargo_id=$1 order by module_key',[qa])).rows;
    assert.deepEqual(grants,[{module_key:'fin_compras',access_level:'LEC'},{module_key:'mant_operaciones',access_level:'LEC'}]);
    const prod=await request('prod_operaciones','ED',cargo);
    assert.equal(prod.single_approver_id,admin);
    assert.equal((await decide(admin,prod.id)).rows[0].result,'applied');
    assert.deepEqual((await db.query('select allowed_modules from role_matrix_single_approval_policies where id=$1',[policy])).rows[0].allowed_modules,['prod_operaciones']);
    await assert.rejects(db.query("update role_matrix_qa_single_approval_scope set qa_profile_id=$1 where cargo_id=$2",[worker,qa]),/scope is immutable/);
  } finally { await db.close(); }
});
