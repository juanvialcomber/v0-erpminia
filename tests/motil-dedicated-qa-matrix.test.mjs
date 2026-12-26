import test from 'node:test';
import assert from 'node:assert/strict';
import { DEDICATED_QA_CARGO_ID as qa, nextMatrixAccess, isAllowedMatrixRequest } from '../lib/auth/dedicated-qa-matrix.ts';

test('dedicated QA requests direct read or revoke only for its permitted modules', () => {
  for (const moduleKey of ['mant_operaciones', 'fin_compras']) {
    assert.equal(nextMatrixAccess(qa, moduleKey, 'SR'), 'LEC');
    assert.equal(nextMatrixAccess(qa, moduleKey, 'LEC'), 'SR');
    assert.equal(nextMatrixAccess(qa, moduleKey, 'ED'), 'SR');
    assert.equal(isAllowedMatrixRequest(qa, moduleKey, 'LEC', 'upsert'), true);
    assert.equal(isAllowedMatrixRequest(qa, moduleKey, 'ED', 'upsert'), false);
  }
  assert.equal(nextMatrixAccess(qa, 'fin_finanzas', 'SR'), null);
  assert.equal(isAllowedMatrixRequest(qa, 'fin_finanzas', 'LEC', 'upsert'), false);
  assert.equal(isAllowedMatrixRequest(qa, 'fin_finanzas', 'ED', 'upsert'), false);
  assert.equal(isAllowedMatrixRequest(qa, 'fin_finanzas', 'SR', 'upsert'), true);
  assert.equal(isAllowedMatrixRequest(qa, 'fin_compras', null, 'delete'), true);
  assert.equal(isAllowedMatrixRequest(qa, 'fin_compras', 'LEC', 'unknown'), false);
});

test('existing cargos retain their previous cycle and request dispatch', () => {
  for (const [current, next] of [['SR', 'ED'], ['ED', 'LEC'], ['LEC', 'SR']]) {
    assert.equal(nextMatrixAccess('other', 'fin_finanzas', current), next);
  }
  assert.equal(isAllowedMatrixRequest('other', 'fin_finanzas', 'ED', 'upsert'), true);
});


test('Gerente General can request the three approved reads directly, without edit', () => {
  for(const key of ['prod_operaciones','prod_quimica','sos_medio_ambiente']){
    assert.equal(nextMatrixAccess('manager',key,'SR','Gerente General'),'LEC');
    assert.equal(nextMatrixAccess('manager',key,'LEC','Gerente General'),'SR');
    assert.equal(nextMatrixAccess('manager',key,'ED','Gerente General'),'SR');
  }
  assert.equal(nextMatrixAccess('manager','fin_finanzas','SR','Gerente General'),'ED');
  assert.equal(nextMatrixAccess('other','prod_operaciones','SR','Otro cargo'),'ED');
  assert.equal(nextMatrixAccess(qa,'prod_operaciones','SR','Gerente General'),null);
});
