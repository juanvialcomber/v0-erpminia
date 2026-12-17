import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {detectOperationalExceptions,exceptionReference,exceptionRuleForReference,exceptionCsv,exceptionRules} from '../lib/gerencia/operational-exceptions.mjs';
const area=(key,state,metrics)=>({key,name:key,state,metrics:metrics.map(([label,value])=>({label,value})),href:'/dashboard',note:'scope'});
test('automatically recognizes only the allowlisted positive known exception counts',()=>{
  const results=detectOperationalExceptions([
    area('mantenimiento','available',[['OT activas',99],['OT activas con fecha vencida',4]]),
    area('bodega','partial',[['Marcados para compra',2]]),
    area('rrhh','restricted',[['Credenciales vencidas',5]]),
    area('hse','available',[['Planificadas con fecha vencida',0]]),
    area('legal','unavailable',[['Sin archivo contractual registrado',8]]),
  ]);
  assert.deepEqual(results.map(e=>[e.code,e.value,e.priority]),[['ot-overdue',4,'high'],['materials-purchase',2,'medium']]);
});
test('missing, invalid, negative and zero counts never become exceptions',()=>{
  for(const value of [null,undefined,NaN,0,-1,Infinity,1.5,'4'])assert.deepEqual(detectOperationalExceptions([area('mantenimiento','partial',[['OT activas con fecha vencida',value]])]),[]);
  assert.deepEqual(detectOperationalExceptions(undefined),[]);
});
test('every exception has an unambiguous reference and recognized area access rule',()=>{
  assert.equal(new Set(exceptionRules.map(r=>r[0])).size,exceptionRules.length);
  for(const rule of exceptionRules)assert.deepEqual(exceptionRuleForReference(exceptionReference(rule[0],'2026-12-17')),rule);
  for(const ref of ['recovery:ot-overdue:2026-12-17','gantt-review:unknown:2026-12-17','gantt-review:ot-overdue:invalid'])assert.equal(exceptionRuleForReference(ref),undefined);
});
test('daily CSV distinguishes incomplete coverage from positive counts and escapes formulas',()=>{
  const areas=[area('mantenimiento','partial',[['OT activas con fecha vencida',3]]),area('legal','restricted',[])];
  const csv=exceptionCsv('2026-12-17','2026-12-17T12:00:00Z',detectOperationalExceptions(areas),areas);
  assert.ok(csv.startsWith('\uFEFF'));assert.match(csv,/"3";"Alta";"partial"/);
  assert.match(csv,/"legal";"Cobertura de fuente";"";"";"restricted"/);
  assert.ok(exceptionCsv("=1","x",[],areas).includes(String.fromCharCode(34,39)+"=1"+String.fromCharCode(34)));
});
test('route revalidates permissions, source and date, and existing actions recheck access',()=>{
  const route=readFileSync(new URL('../app/api/gerencia/operational-exceptions/route.ts',import.meta.url),'utf8');
  assert.match(route,/ctx.role!=='admin'&&ctx.role!=='superadmin'/);
  assert.match(route,/eq\('organization_id',ctx.organizationId\)/);
  assert.match(route,/eq\('status','active'\)/);
  assert.match(route,/canAccessException\(assignee.id,assignee.role,reference,true\)/);
  assert.match(route,/detectOperationalExceptions\(areas\).find/);
  assert.match(route,/day!==today/);assert.match(route,/dueDate<today/);
  assert.match(route,/23505/);
  const actions=readFileSync(new URL('../app/api/actions/commitments/route.ts',import.meta.url),'utf8');
  assert.match(actions,/canAccessException\(ctx.userId,ctx.role,row.source_reference\)/);
  assert.match(actions,/canAccessException\(ctx.userId,ctx.role,current.source_reference,true\)/);
});
