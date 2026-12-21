import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {projectBalanceCandidates} from '../lib/production/balance-review-candidates.mjs';

const v=(grade,tons=100)=>({values:{headGrade:grade,treatedTms:tons},derivedRecovery:null});
const t=(sourceSeries,date,shift,versions)=>({sourceSeries,date,shift,versions,latest:versions.at(-1)??null,issues:[]});
test('different values within one turn are not presented as the latest correct reading',()=>{
  const [r]=projectBalanceCandidates([t(1,'2026-10-09','B',[v(1.1),v(1.3)])]);
  assert.equal(r.visible.headGrade,null);
  assert.equal(r.visible.treatedTms,100);
  assert.deepEqual(r.conflictingFields,['headGrade']);
  assert.equal(r.turn.versions.length,2);
});
test('different source series for the same day and shift flag conflict without combining evidence',()=>{
  const first=t(1,'2026-10-09','B',[v(1.1)]);
  const other=t(2,'2026-10-09','B',[v(1.3)]);
  const separate=t(2,'2026-10-09','A',[v(1.5)]);
  const rows=projectBalanceCandidates([first,other,separate]);
  assert.deepEqual(rows.map(x=>x.visible.headGrade),[null,null,1.5]);
  assert.deepEqual(rows.map(x=>x.turn.sourceSeries),[1,2,2]);
});
test('zero is preserved; missing stays blank; equal values do not raise conflict',()=>{
  const rows=projectBalanceCandidates([t(1,'2026-10-09','A',[v(0),v(0)]),t(1,'2026-10-09','B',[v(null)]),t(1,'2026-10-10','A',[])]);
  assert.deepEqual(rows.map(x=>x.visible.headGrade),[0,null,null]);
  assert.ok(rows.every(x=>x.conflictingFields.length===0));
});
test('Chemistry opens all evidence, keeps originals and does not write',()=>{
  const ui=readFileSync(new URL('../components/production/plant-report-review.tsx',import.meta.url),'utf8');
  assert.match(ui,/useState\(scope==='plant'\)/);
  assert.match(ui,/conflictingFields\.includes\(key\)\?'En conflicto'/);
  assert.match(ui,/Cabeza \{value\(version\.values\.headGrade\)\}/);
  assert.match(ui,/publicationAllowed!==false/);
  assert.match(ui,/whatsapp-evidence/);
  assert.doesNotMatch(ui,/method:\s*['"](?:POST|PATCH|PUT|DELETE)/);
});
