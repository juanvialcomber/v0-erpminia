import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import identity from '../qa/playwright/dedicated-identity.cjs';

const {CARGO,NAME,assertDedicatedQaAccess}=identity;
const sql=await readFile(new URL('../scripts/sql/provision-dedicated-qa-cargo.sql',import.meta.url),'utf8');
const org='00000000-0000-4000-8000-000000000010', other='00000000-0000-4000-8000-000000000011';
const oldCargo='00000000-0000-4000-8000-000000000012', user='00000000-0000-4000-8000-000000000013', user2='00000000-0000-4000-8000-000000000014';
const email='qa@example.invalid';
const valid={isAdmin:false,role:'viewer',hasCargo:true,cargoId:CARGO,cargoName:NAME,organizationId:org,user:{email},access:{mant_operaciones:'LEC',fin_compras:'LEC',fin_finanzas:'SR'}};

test('admit only the dedicated non-admin identity and exact read-only modules',()=>{
  assert.doesNotThrow(()=>assertDedicatedQaAccess(valid,email));
  for(const changes of [
    {isAdmin:true},{role:'manager'},{hasCargo:false},{cargoId:oldCargo},
    {cargoName:'Personal'},{organizationId:null},{user:{email:'other@example.invalid'}},
    {access:{mant_operaciones:'LEC',fin_compras:'ED'}},
    {access:{mant_operaciones:'LEC'}},
    {access:{mant_operaciones:'LEC',fin_compras:'LEC',fin_finanzas:'LEC'}},
    {access:{mant_operaciones:'LEC',fin_compras:'LEC',admin:'ED'}},
    {access:{mant_operaciones:'LEC',fin_compras:'LEC',unknown:'UNKNOWN'}}
  ]) assert.throws(()=>assertDedicatedQaAccess({...valid,...changes},email),/QA_/);
});

test('new cargo starts empty and cannot receive edit, unrelated read, shared or administrative access',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.cargos(id uuid primary key,name text unique,display_order integer);
      create table public.profiles(id uuid primary key,cargo_id uuid references public.cargos,organization_id uuid,role text);
      create table public.user_roles(user_id uuid references public.profiles,organization_id uuid,role text);
      create table public.role_matrix(cargo_id uuid references public.cargos,module_key text,access_level text, primary key(cargo_id,module_key));
      insert into public.cargos values ('${oldCargo}','Existing',1);
      insert into public.role_matrix values ('${oldCargo}','fin_finanzas','ED');
      create function public.existing_approval_guard() returns trigger language plpgsql as $$
      begin if current_setting('app.role_matrix_approved_change',true) is distinct from '1' then raise exception 'approved request required'; end if; return new; end $$;
      create trigger existing_approval_guard before insert or update on public.role_matrix for each row execute function public.existing_approval_guard();
    `);
    await db.exec(sql);
    assert.equal((await db.query('select count(*)::int n from public.role_matrix where cargo_id=$1',[CARGO])).rows[0].n,0);
    assert.equal((await db.query('select access_level from public.role_matrix where cargo_id=$1',[oldCargo])).rows[0].access_level,'ED');
    await assert.rejects(db.query("insert into public.role_matrix values ($1,'mant_operaciones','LEC')",[CARGO]),/approved request required/);
    await db.exec("set app.role_matrix_approved_change='1'");
    await db.query("insert into public.role_matrix values ($1,'mant_operaciones','LEC'),($1,'fin_compras','LEC')",[CARGO]);
    await assert.rejects(db.query("update public.role_matrix set access_level='ED' where cargo_id=$1",[CARGO]),/MOTIL_QA_MODULE_SCOPE_DENIED/);
    await assert.rejects(db.query("insert into public.role_matrix values ($1,'fin_finanzas','LEC')",[CARGO]),/MOTIL_QA_MODULE_SCOPE_DENIED/);
    await db.query("insert into public.role_matrix values ($1,'fin_finanzas','SR')",[CARGO]);
    await assert.rejects(db.query("insert into public.profiles values ($1,$2,$3,'admin')",[user,CARGO,org]),/MOTIL_QA_PROFILE_SCOPE_DENIED/);
    await db.query("insert into public.profiles values ($1,$2,$3,'viewer')",[user,CARGO,org]);
    await db.query("insert into public.user_roles values ($1,$2,'viewer')",[user,org]);
    await assert.rejects(db.query("insert into public.profiles values ($1,$2,$3,'viewer')",[user2,CARGO,other]),/motil_dedicated_qa_single_profile/);
    await assert.rejects(db.query("update public.profiles set organization_id=$1 where id=$2",[other,user]),/MOTIL_QA_PROFILE_SCOPE_DENIED/);
    await assert.rejects(db.query("update public.profiles set role='admin' where id=$1",[user]),/MOTIL_QA_PROFILE_SCOPE_DENIED/);
    await assert.rejects(db.query("insert into public.user_roles values ($1,$2,'viewer')",[user,other]),/MOTIL_QA_MEMBERSHIP_SCOPE_DENIED/);
    await assert.rejects(db.query("update public.user_roles set role='admin' where user_id=$1",[user]),/MOTIL_QA_MEMBERSHIP_SCOPE_DENIED/);
    // Other cargos are outside the QA-specific ceiling and keep the actual legacy gate.
    await db.query("update public.role_matrix set access_level='ED' where cargo_id=$1",[oldCargo]);
    await db.exec("reset app.role_matrix_approved_change");
    await assert.rejects(db.query("update public.role_matrix set access_level='LEC' where cargo_id=$1",[oldCargo]),/approved request required/);
  }finally{await db.close();}
});
