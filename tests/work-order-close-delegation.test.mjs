import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {isFluidClosureDeclarationCurrent} from '../lib/maintenance/fluid-closure-consistency.mjs';

const declaration = {
  actor_id:'ariel', event_at:'2026-12-22T16:00:00Z',
  payload:{fluids_used:true, fluid_usage_count:1, declared_by_assigned_executor:false, declared_by_closure_supervisor:true},
};
const usage=[{created_at:'2026-12-22T15:00:00Z'}];
test('supervisor evidence needs matching verified authority and remains subject to freshness',()=>{
  assert.equal(isFluidClosureDeclarationCurrent(declaration,'ariel',usage),false);
  assert.equal(isFluidClosureDeclarationCurrent(declaration,'ariel',usage,true),true);
  assert.equal(isFluidClosureDeclarationCurrent(declaration,'felipe',usage,true),false);
  assert.equal(isFluidClosureDeclarationCurrent(declaration,'ariel',[{...usage[0],updated_at:'2026-12-22T17:00:00Z'}],true),false);
  assert.equal(isFluidClosureDeclarationCurrent(declaration,'ariel',[],true),false);
});
test('delegation is scoped, read-only for service runtime, and cannot self-approve',()=>{
  const code=readFileSync('lib/maintenance/work-order-close-delegation.ts','utf8');
  assert.match(code,/eq\('organization_id', context\.organizationId\)\.eq\('work_order_id', workOrderId\)/);
  assert.match(code,/delegation\.supervisor_profile_id !== context\.userId/);
  assert.match(code,/now < Date\.parse\(delegation\.expires_at\)/);
  const sql=readFileSync('supabase/migrations/20261222150500_work_order_close_delegations.sql','utf8');
  assert.match(sql,/enable row level security/i);
  assert.match(sql,/grant select on table public.work_order_close_delegations to service_role/i);
  const review=readFileSync('app/api/maintenance/work-orders/[id]/review/route.ts','utf8');
  assert.match(review,/delegatedDeclaration && fluidDeclaration\?\.actor_id === context.userId/);
  assert.match(review,/Un supervisor distinto debe aprobar/);
  const close=readFileSync('app/api/maintenance/work-orders/[id]/close/route.ts','utf8');
  assert.match(close,/effectiveHours = delegated \? timerHours/);
  assert.match(close,/timerState\.timer_status === 'running'/);
});

test('runtime refuses another order, another supervisor, inactive people and expiry', async ()=>{
  const {canSignDelegatedClosure, validDelegatedDeclaration}=await import('../lib/maintenance/work-order-close-delegation.ts');
  const now=Date.now(), authorized_at=new Date(now-60_000).toISOString();
  const valid={work_order_id:'target',organization_id:'tenant',supervisor_profile_id:'ariel',authorized_at,expires_at:new Date(now+60_000).toISOString()};
  const staff={id:'person',organization_id:'tenant',profile_id:'ariel',employment_status:'active'};
  const context=(record=valid, people=[staff], userId='ariel', organizationId='tenant')=>({
    role:'jefe_mantencion',userId,organizationId,
    supabase:{from(table){
      const specs={};const rows=table==='people'?people:record?[record]:[];
      const match=()=>rows.filter(r=>Object.entries(specs).every(([key,value])=>r[key]===value));
      return {select(){return this},eq(key,value){specs[key]=value;return this},
        async maybeSingle(){return {data:match()[0]||null,error:null}},
        async limit(){return {data:match(),error:null}}};
    }},
  });
  assert.equal(await canSignDelegatedClosure(context(), 'target'),true);
  assert.equal(await canSignDelegatedClosure(context(), 'another'),false);
  assert.equal(await canSignDelegatedClosure(context(valid, [staff], 'another'), 'target'),false);
  assert.equal(await canSignDelegatedClosure(context(valid, [staff], 'ariel', 'anotherTenant'), 'target'),false);
  assert.equal(await canSignDelegatedClosure(context(valid,[{...staff,employment_status:'inactive'}]),'target'),false);
  assert.equal(await canSignDelegatedClosure(context({...valid,expires_at:new Date(now-1).toISOString()}),'target'),false);
  assert.equal(await validDelegatedDeclaration(context(), 'target', {...declaration,event_at:new Date(now).toISOString()}),true);
  assert.equal(await validDelegatedDeclaration(context(), 'another', {...declaration,event_at:new Date(now).toISOString()}),false);
});
