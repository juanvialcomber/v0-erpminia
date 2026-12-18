import test from 'node:test';
import assert from 'node:assert/strict';
import {readReconciliationScope,reconciliationScopeSearch} from '../lib/project-control/reconciliation-view-scope.mjs';

const fallback = '2026-12';
const scope = {period:'2026-10',source:'invoice',project:'12345678-1234-1234-1234-123456789abc',filter:'pending'};
test('Finance view restores the selected period, source, project and review state after reload', ()=>{
  const href=reconciliationScopeSearch('?panel=summary',scope);
  assert.deepEqual(readReconciliationScope(href,fallback),scope);
  assert.equal(new URLSearchParams(href).get('panel'),'summary');
});
test('clearing filters preserves period and source', ()=>{
  const current=reconciliationScopeSearch('',scope);
  const reset=reconciliationScopeSearch(current,{...scope,project:'',filter:'all'});
  assert.equal(reset,'period=2026-10&fuente=invoice');
});
test('invalid scope cannot become an invalid reconciliation request', ()=>{
  assert.deepEqual(readReconciliationScope('?period=2026-99&fuente=nope&project=------------------------------------&estado=nope',fallback),{
    period:fallback,source:'accounting',project:'',filter:'all',
  });
});
