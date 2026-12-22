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

test('photo evidence is linked to one physical box in the same organization and sondaje', () => {
  const route = readFileSync('app/api/produccion/geologia/testigoteca/fotos/route.ts','utf8');
  const sql = readFileSync('supabase/migrations/20261222160300_geologia_testigoteca_inventory.sql','utf8');
  assert.match(sql,/foreign key \(organization_id,drill_hole_id,core_box_id\)/i);
  assert.match(sql,/unique index geology_box_image_digest_idx/);
  assert.match(route,/requireModuleAccess\(request, MODULE_KEYS.PROD_GEOLOGIA, true\)/);
  assert.match(route,/eq\('organization_id', context.organizationId\)\.eq\('core_box_id', boxId\)/);
  assert.match(route,/drill_hole_id: box.drill_hole_id, core_box_id: box.id/);
  assert.match(route,/private, no-store/);
  assert.doesNotMatch(route,/getPublicUrl|cdn\.supabase/);
});

test('box photo MIME must agree with image signature and accepts only known evidence types', async () => {
  const { boxPhotoExtension, isBoxPhotoKind } = await import('../lib/geology-ai/testigoteca-photos.mjs');
  assert.equal(boxPhotoExtension(Uint8Array.from([255,216,255,224]), 'image/jpeg'), 'jpg');
  assert.equal(boxPhotoExtension(Uint8Array.from([137,80,78,71,13,10,26,10]), 'image/png'), 'png');
  assert.equal(boxPhotoExtension(Uint8Array.from([82,73,70,70,0,0,0,0,87,69,66,80,86,80,56,32]), 'image/webp'), 'webp');
  assert.equal(boxPhotoExtension(Uint8Array.from([255,216,255,224]), 'image/png'), null);
  assert.equal(boxPhotoExtension(Uint8Array.from([60,115,118,103]), 'image/jpeg'), null);
  assert.equal(isBoxPhotoKind('general'), true);
  assert.equal(isBoxPhotoKind('detail'), true);
  assert.equal(isBoxPhotoKind('inferred'), false);
});

test('box inventory is the default and photos, movements and rig sources have separate views', () => {
  const screen = readFileSync('components/production/geologia-testigoteca.tsx', 'utf8');
  assert.match(screen,/\[section, setSection\] = useState\('boxes'\)/);
  for (const panel of ['boxes','photos','moves','rigs']) {
    assert.match(screen,new RegExp('<TabsTrigger value="' + panel + '"'));
    assert.match(screen,new RegExp('<TabsContent value="' + panel + '"'));
  }
  assert.match(screen,/<TabsContent value="photos">[\s\S]*?<GeologiaBoxPhotos key=\{selected.id\} boxId=\{selected.id\}/);
  assert.match(screen,/const movementBox = allMovements \? undefined : selected/);
  assert.match(screen,/detail.inventoryReady && detail.canWrite && showMove \? <form/);
});
