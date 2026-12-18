import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { areaAcceptanceCapability, pilotAcceptanceGuides, summarizeCentralPilotOpenings } from '../lib/gerencia/gantt-pilot-acceptance.mjs';
import { buildAcceptanceFollowup } from '../lib/gerencia/gantt-acceptance-followup.mjs';

const evidence = (canonical_product_id, count_id) => ({canonical_product_id, count_id});
const file = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('a backed pilot opening is not an accepted area', () => {
  const pilot = summarizeCentralPilotOpenings([evidence('p1','c1')], [evidence('p1','c1')]);
  assert.deepEqual(pilot, {state:'available',count:1});
  const matrix = buildAcceptanceFollowup([{key:'bodega',endsOn:'2026-12-31'}],[],'2026-12-17');
  assert.equal(matrix.counts.accepted,0);
  assert.equal(matrix.rows[0].state,'pending');
  assert.match(pilotAcceptanceGuides.bodega.evidence,/10–15 materiales/);
});

test('zero, unavailable, duplicate and mismatched pilot evidence are distinguished', () => {
  const valid = evidence('p1','c1');
  assert.deepEqual(summarizeCentralPilotOpenings([],[]), {state:'available',count:0});
  for (const pair of [[null,[]],[[valid],[]],[[],[valid]],[[valid],[evidence('p1','c2')]],[[valid,valid],[valid]],[[valid],[valid,valid]],[[valid,evidence('p2','c1')],[valid]]]) {
    assert.deepEqual(summarizeCentralPilotOpenings(...pair), {state:'unavailable',count:null});
  }
});

test('not enabled is not the same as the current account lacking write permission', () => {
  assert.equal(areaAcceptanceCapability('bodega',null,[]),'unknown');
  assert.equal(areaAcceptanceCapability('bodega',['minas'],['minas']),'not_enabled');
  assert.equal(areaAcceptanceCapability('minas',['minas'],[]),'read_only');
  assert.equal(areaAcceptanceCapability('minas',['minas'],['minas']),'can_review');
});

test('acceptance writes stay limited to Minas; pilot reads require existing Bodega scope', () => {
  const route=file('app/api/gerencia/gantt-acceptance/route.ts');
  assert.match(route,/const REVIEWABLE_UNIT_KEYS = \['minas'\]/);
  assert.match(route,/acceptanceEnabledUnitKeys: REVIEWABLE_UNIT_KEYS/);
  assert.match(route,/if \(!REVIEWABLE_UNIT_KEYS\.includes\(unitKey/);
  const reader=file('lib/gerencia/gantt-live-evidence.ts');
  assert.match(reader,/admin\|\|canReadGanttEvidence\(matrix\[MODULE_KEYS\.BODEGA_INVENTARIO\]\) \? readBodegaPilot/);
  assert.match(reader,/\.eq\('organization_id', org\)\.eq\('code', '002'\)/);
  assert.match(reader,/\.eq\('movement_kind', 'opening'\)\s*\.eq\('posting_state', 'posted'\)/);
  assert.match(reader,/positions\.count !== positions\.data\?\.length \|\| openings\.count !== openings\.data\?\.length/);
});
