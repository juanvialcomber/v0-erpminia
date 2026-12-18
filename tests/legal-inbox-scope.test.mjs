import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isControlledUatPayable, isGonzaloHseAction } from '../lib/legal/inbox-scope.mjs';

test('exclude only Gonzalo-owned HSE actions without a separate Legal assignee', () => {
  assert.equal(isGonzaloHseAction({ source_module: 'SOSTENIBILIDAD', operational_owner: ' Gonzalo   Canales ', legal_owner: null }), true);
  assert.equal(isGonzaloHseAction({ source_module: 'prevención de riesgos', operational_owner: 'Gonzalo Canales', legal_owner: '' }), true);
  assert.equal(isGonzaloHseAction({ source_module: 'sostenibilidad', operational_owner: 'Gonzalo Canales', legal_owner: 'Elías' }), false);
  assert.equal(isGonzaloHseAction({ source_module: 'sostenibilidad', operational_owner: null }), false);
  assert.equal(isGonzaloHseAction({ source_module: 'contratos', operational_owner: 'Gonzalo Canales' }), false);
  assert.equal(isGonzaloHseAction({ source_module: 'hse', operational_owner: 'Gonzalo Canales Díaz' }), false);
});

test('exclude explicit UAT invoice/supplier prefixes, never general substrings', () => {
  assert.equal(isControlledUatPayable({ invoice_number: ' uat-001 ' }, { trade_name: 'Proveedor' }), true);
  assert.equal(isControlledUatPayable({ invoice_number: '123' }, { legal_name: 'UAT-Proveedor', trade_name: 'Otro' }), true);
  assert.equal(isControlledUatPayable({ invoice_number: '123' }, { legal_name: 'Automotora Cuatro' }), false);
  assert.equal(isControlledUatPayable(null, undefined), false);
});

test('server filters source records before mapping or calculating Legal Actions totals', async () => {
  const route = await readFile(new URL('../app/api/legal/inbox/route.ts', import.meta.url), 'utf8');
  assert.match(route, /filter\(\(row\) => !isGonzaloHseAction\(row\)\)\.map/);
  assert.match(route, /return \(!row\.invoice_id \|\| !!invoice\) && !isControlledUatPayable\(invoice, supplier\)/);
  assert.match(route, /const data = \[\.\.\.legalItems, \.\.\.financeItems, \.\.\.progressItems\]/);
  assert.match(route, /overdue: data\.filter/);
});
