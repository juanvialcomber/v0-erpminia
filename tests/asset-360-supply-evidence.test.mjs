import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const module = { exports: {} };
const code = ts.transpileModule(readFileSync(new URL('../components/maintenance/asset-360/format.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
runInNewContext(code, { module, exports: module.exports });
const { supplyNumber, supplyTotal, supplyLabel } = module.exports;

test('unknown, invalid, explicit zero and decimal quantities stay distinct', () => {
  for (const value of [null, undefined, '', ' ', 'bad', -1, Infinity, false, '0x10']) {
    assert.equal(supplyNumber(value), null);
    assert.equal(supplyLabel(value, 'OC'), 'OC: sin dato');
  }
  assert.equal(supplyLabel(0, 'OC'), '0 OC');
  assert.equal(supplyLabel('0', 'OC'), '0 OC');
  assert.equal(supplyNumber('1.5', true), null);
  assert.equal(supplyLabel('1.5', 'instalados', false), '1,5 instalados');
});

test('active order totals preserve unknown and confirmed empty coverage', () => {
  assert.equal(supplyTotal(null), null);
  assert.equal(supplyTotal([0, null]), null);
  assert.equal(supplyTotal([1, '']), null);
  assert.equal(supplyTotal([]), 0);
  assert.equal(supplyTotal([0, '2', 3]), 5);
  assert.equal(supplyTotal([Number.MAX_SAFE_INTEGER, 1]), null);
});
