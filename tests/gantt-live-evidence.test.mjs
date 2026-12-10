import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeGanttPurchases, summarizeGanttSource, canReadGanttEvidence } from '../lib/gerencia/gantt-live-evidence.mjs';

test('procurement aggregates canonical request identities, not joined rows',()=>{
  const rows=[{intake_request_id:'a',pipeline_status:'ready_for_issue'},{intake_request_id:'a',pipeline_status:'ready_for_issue'},{intake_request_id:'b',pipeline_status:'closed'}];
  assert.deepEqual(summarizeGanttPurchases(rows,3,null),{state:'available',total:2,stages:[{status:'closed',count:1},{status:'ready_for_issue',count:1}]});
  assert.deepEqual(summarizeGanttPurchases([],0,null),{state:'available',total:0,stages:[]});
});
test('a truncated, failed or contradictory source does not produce a zero or a completion claim',()=>{
  const rows=[{intake_request_id:'a',pipeline_status:'ready_for_issue'}];
  for(const r of [summarizeGanttPurchases(rows,2,null),summarizeGanttPurchases(null,null,true),summarizeGanttPurchases(rows.concat({intake_request_id:'a',pipeline_status:'closed'}),2,null)]){
    assert.notEqual(r.state,'available');assert.equal(r.total,null);assert.deepEqual(r.stages,[]);
  }
});
test('source cutoff preserves actual document period and rejects conflicting versions',()=>{
  const row={source_file:'stock.xlsx',period_start:'2026-11-01',period_end:'2026-11-30'};
  assert.deepEqual(summarizeGanttSource([row],null),{state:'available',file:'stock.xlsx',start:'2026-11-01',end:'2026-11-30'});
  assert.equal(summarizeGanttSource([row,{...row,source_file:'duplicate.xlsx'}],null).state,'conflict');
  assert.equal(summarizeGanttSource([],null).state,'missing');
  assert.equal(summarizeGanttSource(null,true).state,'unavailable');
});
test('gantt approval is not a source-module read grant; existing read scope remains mandatory',()=>{
  assert.equal(canReadGanttEvidence('ED'),true);assert.equal(canReadGanttEvidence('LEC'),true);
  assert.equal(canReadGanttEvidence('SR'),false);assert.equal(canReadGanttEvidence(undefined),false);
  const loader=readFileSync(new URL('../lib/gerencia/gantt-live-evidence.ts',import.meta.url),'utf8');
  assert.match(loader,/canReadGanttEvidence\(matrix\[MODULE_KEYS\.PROD_OPERACIONES\]\)/);
  assert.match(loader,/canReadGanttEvidence\(matrix\[MODULE_KEYS\.FIN_COMPRAS\]\)/);
  assert.match(loader,/eq\('organization_id',context\.organizationId\)/);
  assert.doesNotMatch(loader,/\.insert\(|\.update\(|\.delete\(/);
});
