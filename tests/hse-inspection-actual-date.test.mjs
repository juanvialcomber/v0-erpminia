import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseInspectionActualDate as actual} from '../lib/hse/inspection-actual-date.mjs';
test('planned never substitutes its date; completed/closed require a real execution date',()=>{
 assert.equal(actual(undefined,'planificada'),null);
 for(const s of ['realizada','cerrada'])assert.throws(()=>actual('',s),/no se toma/);
 assert.throws(()=>actual('2026-07-08','planificada'),/no debe/);
});
test('different execution date, valid leap day and Excel date stay exact',()=>{
 assert.equal(actual('13/07/2026','realizada'),'2026-07-13');
 assert.equal(actual('29-02-2028','cerrada'),'2028-02-29');
 assert.equal(actual(new Date('2026-07-13T00:00:00Z'),'realizada'),'2026-07-13');
 for(const value of ['2026-02-30','2027-02-29','2026-07-13T00:00:00Z',0])assert.throws(()=>actual(value,'realizada'),/inválida/);
});
test('import resolves all dates before any writes; manual routes use the distinct field',()=>{
 const s=readFileSync(new URL('../app/api/sostenibilidad/inspecciones/route.ts',import.meta.url),'utf8');
 assert.match(s,/const rows = await parseImportFile\(file\)/);
 assert.match(s,/fecha_realizada: row.fecha_realizada/);
 assert.equal([...s.matchAll(/parseInspectionActualDate\(body.fecha_realizada, estado\)/g)].length,2);
 assert.doesNotMatch(s,/fecha_realizada:\s*[^\n]*fecha_planificada/);
 for(const filename of ['inspeccion-modal.tsx','inspeccion-externa-modal.tsx']){
   const form=readFileSync(new URL('../components/sostenibilidad/'+filename,import.meta.url),'utf8');
   assert.match(form,/register\('fecha_realizada'\)/);
 }
});
