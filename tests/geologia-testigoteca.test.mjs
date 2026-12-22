import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {boxCode,testigotecaAction} from '../lib/geology-ai/testigoteca-input.mjs';

const id='12345678-1234-1234-1234-123456789abc';
const receive={ action:'receive',holeId:id, code:' cx-42 ',number:'2',from:'0',to:'4,125',location:' Bodega  A ',reason:'Recepción en terreno' };
test('validates the real box, accepts comma meters and the zero starting point',()=>{
  assert.deepEqual(testigotecaAction(receive),{...receive,code:'CX-42',number:2,from:0,to:4.125,location:'Bodega A'});
  assert.equal(boxCode('https://other.example/?x=1'),null);
  for (const patch of [{holeId:'invalid'},{from:''},{to:'0'},{to:'1e3'},{to:4.12345},{number:0},{location:' '},{reason:'x'}]) {
    assert.equal(testigotecaAction({...receive,...patch}),null);
  }
});
test('moves require an explicit box, version, location and reason',()=>{
  const move={action:'relocate',boxId:id,version:2,location:'Estante 4-B',reason:'Nueva posición'};
  assert.deepEqual(testigotecaAction(move),move);
  assert.equal(testigotecaAction({...move,version:null}),null);
  assert.equal(testigotecaAction({...move,boxId:null}),null);
});
test('tenant gates, no inventory inference and per-box append-only trail',()=>{
  const route=readFileSync('app/api/produccion/geologia/testigoteca/route.ts','utf8');
  const sql=readFileSync('supabase/migrations/20261222160300_geologia_testigoteca_inventory.sql','utf8');
  const screen=readFileSync('components/production/geologia-testigoteca.tsx','utf8');
  assert.match(route,/requireModuleAccess\(request, MODULE_KEYS.PROD_GEOLOGIA, true\)/);
  assert.match(route,/p_organization_id: context.organizationId, p_actor_id: context.userId/);
  assert.match(route,/inventoryReady: !physical.error/);
  assert.doesNotMatch(route,/insert\(/);
  assert.match(sql,/for update/i);
  assert.match(sql,/version is distinct from p_expected_version/i);
  assert.match(sql,/b.from_m<p_to and p_from<b.to_m/);
  assert.match(sql,/enable row level security/i);
  assert.match(sql,/unique \(organization_id,box_code\)/);
  assert.doesNotMatch(sql,/production_drilling_source_reports/);
  assert.match(screen,/inventario físico no habilitado|inventario físico aún no está habilitado/i);
  assert.match(screen,/Expediente geológico/i);
});

test('hole detail projection remains a literal for Supabase type inference',()=>{
  const route=readFileSync('app/api/produccion/geologia/testigoteca/route.ts','utf8');
  assert.match(route,/const HOLE_DETAIL_FIELDS = `[^$`]*drill_rig_asset_id[^$`]*coordinate_reference` as const;/);
  assert.match(route,/from\('production_drill_holes'\)\.select\(HOLE_DETAIL_FIELDS\)/);
});
