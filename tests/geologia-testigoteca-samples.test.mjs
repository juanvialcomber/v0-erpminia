import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sampleBoxCoverage } from '../lib/geology-ai/testigoteca-sample-coverage.mjs';

const sample = (from, to) => ({depth_from_m:from, depth_to_m:to});
const box = (id, from, to) => ({id, box_code:id, from_m:from, to_m:to});
const boxes = [box('B', 13.5, 15), box('A', 12, 13.5), box('C', 15, 16)];

test('one sample crossing two consecutive boxes is covered by two clipped spans', () => {
  assert.deepEqual(sampleBoxCoverage(sample(13.2,14.4), boxes, true), {
    status:'complete', spans:[
      {boxId:'A', code:'A', fromM:13.2, toM:13.5},
      {boxId:'B', code:'B', fromM:13.5, toM:14.4},
    ],
  });
});

test('touching boundaries do not add an adjacent box and zero is a valid starting meter', () => {
  assert.deepEqual(sampleBoxCoverage(sample(13.5,15), boxes, true).spans.map(s => s.code), ['B']);
  assert.equal(sampleBoxCoverage(sample(0,1), [box('Z',0,1)], true).status, 'complete');
});

test('gaps, no boxes, and clipped inventory are distinct states', () => {
  assert.equal(sampleBoxCoverage(sample(12,16), [boxes[1], boxes[2]], true).status, 'partial');
  assert.equal(sampleBoxCoverage(sample(1,2), boxes, true).status, 'no_box');
  assert.equal(sampleBoxCoverage(sample(1,2), boxes, false).status, 'unverified');
  assert.equal(sampleBoxCoverage(sample(12,13), boxes, false).status, 'complete');
  assert.equal(sampleBoxCoverage(sample(12,16), [box('A', 12, 13), box('B', 12, 15)], true).status, 'partial');
});

test('missing, reversed, non-finite and zero-length intervals are not evidence', () => {
  for (const value of [sample(null,15), sample(15,12), sample(Infinity,15), sample(12,12), sample(-1,10)]) {
    assert.deepEqual(sampleBoxCoverage(value, boxes, true), {status:'no_interval', spans:[]});
  }
});

test('canonical samples and physical boxes use the same authorized organization and sondaje', () => {
  const route = readFileSync('app/api/produccion/geologia/testigoteca/muestras/route.ts','utf8');
  assert.match(route,/requireModuleAccess\(request, MODULE_KEYS.PROD_GEOLOGIA\)/);
  for (const table of ['production_chemistry_samples','production_geology_core_boxes']) {
    assert.match(route, new RegExp("from\\('" + table + "'\\)[^\\n]*\\n\\s*\\.eq\\('organization_id', organizationId\\)\\.eq\\('drill_hole_id', holeId\\)"));
  }
  assert.match(route,/private, no-store/);
  assert.doesNotMatch(route,/function (POST|PATCH|PUT|DELETE)|\.(insert|update|delete|rpc)\(/);
});
