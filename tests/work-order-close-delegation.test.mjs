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
  const atomic=readFileSync('docs/production/sql/maintenance-close-atomic-v2.review.sql','utf8');
  assert.match(close,/executeAtomicClose/);
  assert.match(atomic,/v_hours:=CASE WHEN v_delegated THEN coalesce\(v_timer_hours,0\)/);
  assert.match(atomic,/v_delegated AND \(w.timer_status<>'idle'/);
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

test('handoff technician sees only own active closure orders, across exact scope', async ()=>{
  const {delegatedTechnicianCloseOrderIds,canSignDelegatedClosure,validDelegatedDeclaration}=await import('../lib/maintenance/work-order-close-delegation.ts');
  const now=Date.now();
  const valid={work_order_id:'target',organization_id:'tenant',technician_profile_id:'mechanic',
    authorized_at:new Date(now-60_000).toISOString(),expires_at:new Date(now+60_000).toISOString()};
  const expired={...valid,work_order_id:'expired',expires_at:new Date(now-10_000).toISOString()};
  const other={...valid,work_order_id:'otherPerson',technician_profile_id:'else'};
  const anotherOrg={...valid,work_order_id:'otherOrg',organization_id:'another'};
  const staff={id:'person',organization_id:'tenant',profile_id:'mechanic',employment_status:'active'};
  const ctx={role:'tecnico',userId:'mechanic',organizationId:'tenant',supabase:{from(table){
    if (table === 'people') return {select(){return this},eq(){return this},async limit(){return {data:[staff]}}};
    let records=[valid,expired,other,anotherOrg];
    return {select(){return this},eq(key,value){records=records.filter(r=>r[key]===value);return this},
      lte(key,value){records=records.filter(r=>r[key]<=value);return this},
      async gt(key,value){return {data:records.filter(r=>r[key]>value)}},
      async maybeSingle(){return {data:records[0]||null}}};
  }}};
  assert.deepEqual(await delegatedTechnicianCloseOrderIds(ctx),['target']);
  assert.equal(await canSignDelegatedClosure(ctx,'target'),true);
  for (const unknown of ['expired','otherPerson','otherOrg','another']) {
    assert.equal(await canSignDelegatedClosure(ctx,unknown),false);
  }
  const declared={actor_id:'mechanic',event_at:new Date(now).toISOString(),payload:{declared_by_assigned_executor:false,declared_by_closure_technician:true}};
  assert.equal(await validDelegatedDeclaration(ctx,'target',declared),true);
  assert.equal(await validDelegatedDeclaration(ctx,'target',{...declared,actor_id:'somebody'}),false);
  assert.equal(await validDelegatedDeclaration(ctx,'expired',declared),false);
});

test('delegated technician can add waste but not update existing disposal or upload evidence',()=>{
  const waste=readFileSync('app/api/maintenance/work-orders/[id]/waste/route.ts','utf8');
  const post=waste.slice(waste.indexOf('export async function POST'),waste.indexOf('export async function PATCH'));
  const patch=waste.slice(waste.indexOf('export async function PATCH'));
  assert.match(waste,/canSignTechnicianCloseHandoff\(context, id\)/);
  assert.match(post,/mutateWaste\(request,params,'generate'\)/);
  assert.match(patch,/mutateWaste\(request,params,'logistics'\)/);
  assert.match(waste,/mode==='generate'&&!baseWrite&&await canSignTechnicianCloseHandoff/);
  assert.match(waste,/motil_record_standalone_waste_v2/);
  const atomicWaste=readFileSync('docs/production/sql/maintenance-waste-writers-v2.review.sql','utf8');
  assert.match(atomicWaste,/p_mode='generate' AND r='tecnico' AND w.status='in_progress'/);
  assert.match(atomicWaste,/p_mode='logistics'/);
  assert.doesNotMatch(patch,/canSignTechnicianCloseHandoff/);
  const evidence=readFileSync('app/api/maintenance/work-orders/[id]/evidence/route.ts','utf8');
  assert.match(evidence,/mode === 'read' && await canSignTechnicianCloseHandoff/);
  const fluids=readFileSync('app/api/maintenance/work-orders/[id]/fluids/route.ts','utf8');
  assert.doesNotMatch(fluids.slice(fluids.indexOf('export async function POST')),/canSignTechnicianCloseHandoff/);
});
