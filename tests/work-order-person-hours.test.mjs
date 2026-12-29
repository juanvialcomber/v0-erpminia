import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeWorkOrderPersonHours, parseWorkOrderSupportHours} from '../lib/maintenance/work-order-person-hours.mjs';
import {changeWorkOrderSupport,readWorkOrderSupport} from '../lib/maintenance/work-order-support.mjs';

const primary='11111111-1111-1111-1111-111111111111';
const helper='22222222-2222-2222-2222-222222222222';
const roster=[{person_id:helper,full_name:'Apoyo'}];
const hh=(actualHours, support=roster, labor=[])=>summarizeWorkOrderPersonHours({responsibleId:primary,responsibleName:'Responsable',actualHours,support,labor});

test('four hours of work can be 8 HH without increasing the OT duration',()=>{
  const support=[{...roster[0],worked_hours:4}];
  const result=hh(4,support);
  assert.equal(result.total,8);
  assert.deepEqual(result.rows.map(p=>p.hours),[4,4]);
  assert.equal(result.pending,0);
  assert.equal(hh(4,[{...roster[0],worked_hours:2}]).total,6);
});

test('missing support hours are not presumed equal to the duration or labeled zero',()=>{
  const result=hh(4);
  assert.equal(result.total,4);
  assert.equal(result.rows[1].hours,null);
  assert.equal(result.pending,1);
  assert.equal(hh(null).hasHours,false);
});

test('database timer hours with full precision round to centihours instead of becoming missing',()=>{
  assert.equal(hh('2.2538888888888889').rows[0].hours,2.25);
  assert.equal(hh('1.4108333333333333').rows[0].hours,1.41);
  assert.equal(hh('2.2650000000000000',[{person_id:helper,full_name:'Apoyo',worked_hours:1.2345}],[{technician_id:helper,hours:'2.5000',ended_at:'2026-12-28T12:00:00Z'}]).rows[1].hours,2.5);
  assert.equal(parseWorkOrderSupportHours('2.2538888888888889'),null);
});

test('canonical closed labor entries win per person and open entries remain pending',()=>{
  const end='2026-12-22T12:10:00Z';
  const result=hh(4,[{...roster[0],worked_hours:4}],[{
    technician_id:primary,hours:3,ended_at:end},
    {technician_id:helper,hours:1.25,ended_at:end},
    {technician_id:helper,hours:0.75,ended_at:end},
    {technician_id:helper,hours:null,ended_at:null},
  ]);
  assert.deepEqual(result.rows.map(p=>p.hours),[3,2]);
  assert.equal(result.total,5);
  assert.equal(result.pending,1);
  assert.equal(hh(4,[{...roster[0],worked_hours:4}],[{technician_id:helper,hours:null,ended_at:null}]).total,4);
});

test('support can store decimal hours, rejects nonpositive values and cannot discard recorded hours',()=>{
  assert.equal(parseWorkOrderSupportHours('2,50'),2.5);
  for (const value of [null,0,'0,00',-1,'1e2','4.999',Infinity]) assert.equal(parseWorkOrderSupportHours(value),null);
  const add=changeWorkOrderSupport([],primary,'add_support',helper,'Apoyo','4');
  assert.equal(add.ok,true);
  assert.equal(readWorkOrderSupport(add.roster)[0].worked_hours,4);
  const set=changeWorkOrderSupport(add.roster,primary,'set_support_hours',helper,null,'2,5');
  assert.equal(set.roster[0].worked_hours,2.5);
  assert.equal(changeWorkOrderSupport(set.roster,primary,'remove_support',helper).ok,false);
  assert.equal(changeWorkOrderSupport([],primary,'add_support',primary,'Responsable',4).ok,false);
});

test('report reads separate hours and writes only the guarded support roster, never OT duration',()=>{
  const route=readFileSync('app/api/maintenance/work-orders/[id]/execution/route.ts','utf8');
  const panel=readFileSync('components/maintenance/work-order-execution-panel.tsx','utf8');
  assert.match(route,/summarizeWorkOrderPersonHours/);
  assert.match(route,/body\.action === 'set_support_hours'/);
  assert.match(route,/motil_can_manage_work_order_support_v1/);
  const block=route.slice(route.indexOf("if (body.action === 'add_support'"),route.indexOf("if (body.action === 'install_part'"));
  const atomic=readFileSync('supabase/migrations/20261229153000_work_order_support_and_hours_access_fix.sql','utf8');
  assert.match(block,/motil_change_work_order_support_preview_v2/);
  assert.match(atomic,/motil_can_manage_work_order_support_v1\(p_org,p_ot,a\)/);
  assert.match(atomic,/SUPPORT_HAS_CANONICAL_LABOR/);
  assert.match(atomic,/SET support_people=next_roster/);
  assert.doesNotMatch(atomic,/SET[^;]*actual_duration_hours/i);
  assert.doesNotMatch(block,/\.update\(/);
  assert.match(panel,/Duración de la OT/);
  assert.match(panel,/Total horas-hombre/);
  assert.match(panel,/HH registradas \(parcial\)/);
});
