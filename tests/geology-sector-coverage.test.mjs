import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildGeologySectorCoverage} from '../lib/geology/sector-coverage.mjs';

const sectors=[{id:'s1',mine_source_id:'m1',name:'Norte'},{id:'s2',mine_source_id:'m2',name:'Norte'}];
const h=(id,mine_source_id,mine_sector_id,extra={})=>({id,mine_source_id,mine_sector_id,...extra});
const get=(holes,readinessRows,extra={})=>buildGeologySectorCoverage({holes,readinessRows,sectors,holeCount:holes.length,readinessCount:readinessRows.length,sectorCount:sectors.length,...extra});

test('same sector name in two mines stays separate; cross-mine IDs are not credited',()=>{
  const holes=[h('a','m1','s1'),h('b','m2','s2'),h('c','m1','s2'),h('d','m1',null)];
  const data=get(holes,holes.map(row=>({drill_hole_id:row.id})));
  assert.equal(data.complete,true);
  assert.deepEqual(data.rows.map(row=>[row.mineId,row.sector,row.holes]),[['m1','Norte',1],['m2','Norte',1],['m1','Sector no verificado',2]]);
});
test('a Topography reference is not coordinates and no date is credited without its source',()=>{
  const holes=[h('a','m1','s1',{collar_easting:0,collar_northing:4,coordinate_reference:'UTM',source_reference:'Libro A',completed_at:'2026-12-21T01:30:00Z'}),
    h('b','m1','s1',{collar_easting:'',collar_northing:4,coordinate_reference:'UTM',completed_at:'2026-12-22'}),
    h('c','m1','s1',{collar_easting:1,collar_northing:2,coordinate_reference:' ',source_reference:'Libro C',completed_at:'2026-02-30T12:00:00Z'})];
  const [row]=get(holes,[{drill_hole_id:'a',explicit_topography_rows:0},{drill_hole_id:'b',explicit_topography_rows:1},{drill_hole_id:'c'}]).rows;
  assert.deepEqual([row.withCoordinates,row.withTopographyReference,row.withSource,row.withVerifiedObservationDate,row.latestObservation],[1,1,2,1,'2026-12-20']);
});
test('any capped or unjoined source leaves the sector reading partial',()=>{
  const holes=[h('a','m1','s1')], ready=[{drill_hole_id:'a'}];
  assert.equal(get(holes,ready,{holeCount:2}).complete,false);
  assert.equal(get(holes,ready,{readinessCount:2}).complete,false);
  assert.equal(get(holes,ready,{sectorCount:null}).complete,false);
  assert.equal(get(holes,[]).complete,false);
});
test('the existing Geology coverage route remains authorized, tenant-scoped and read-only',()=>{
  const api=readFileSync(new URL('../app/api/produccion/geologia/completeness/route.ts',import.meta.url),'utf8');
  const ui=readFileSync(new URL('../components/production/geologia-data-completeness.tsx',import.meta.url),'utf8');
  assert.match(api,/requireModuleAccess\(request, MODULE_KEYS.PROD_GEOLOGIA\)/);
  assert.match(api,/from\('production_mine_sectors'\)[^\n]+organization_id/);
  assert.match(api,/from\('production_mine_sources'\)[^\n]+organization_id/);
  assert.doesNotMatch(api,/export async function (POST|PATCH|PUT|DELETE)/);
  assert.match(ui,/Lectura parcial/);
  assert.match(ui,/Catálogo histórico/);
  assert.match(ui,/Una referencia topográfica no equivale a coordenadas verificadas/);
});
