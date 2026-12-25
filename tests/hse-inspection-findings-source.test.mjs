import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectionFindingCount as count,summarizeInspectionFindings as sum} from '../lib/hse/inspection-findings.mjs';
test('an actual zero is different from null, invalid or unavailable',()=>{
 assert.equal(count(0),0);
 for(const v of [null,undefined,'0',-1,NaN,2.5])assert.equal(count(v),null);
});
test('no-record, partial and all-unknown sources remain distinguishable',()=>{
 assert.deepEqual(sum([]),{total:0,unknown:0});
 assert.deepEqual(sum([{hallazgos_count:null}]),{total:null,unknown:1});
 assert.deepEqual(sum([{hallazgos_count:0},{hallazgos_count:2},{hallazgos_count:null}]),{total:2,unknown:1});
});
test('both list pages keep source failure separate and do not display a fake count',()=>{
 const api=readFileSync(new URL('../app/api/sostenibilidad/inspecciones/route.ts',import.meta.url),'utf8');
 const get=api.slice(api.indexOf('export async function GET'),api.indexOf('export async function POST'));
 assert.equal([...get.matchAll(/status: 503/g)].length,2);
 assert.match(get,/\.eq\('organization_id', context\.organizationId\)/);
 for(const p of ['app/dashboard/sostenibilidad/prevencion-riesgos/inspecciones/page.tsx','app/dashboard/sostenibilidad/prevencion-riesgos/inspecciones-externas/page.tsx']){
  const text=readFileSync(new URL('../'+p,import.meta.url),'utf8');
  assert.match(text,/sourceAvailable/);
  assert.match(text,/inspectionFindingCount\(insp.hallazgos_count\) \?\? 'Sin dato'/);
  assert.match(text,/summarizeInspectionFindings\(filteredInspecciones\)/);
 }
});
