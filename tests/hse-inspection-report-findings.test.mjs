import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseInspectionReportFindings as parse} from '../lib/hse/inspection-report-findings.mjs';
test('blank and missing are null, but explicitly reported zero remains zero',()=>{
 for(const value of [null,undefined,'','  ','""'])assert.equal(parse(value),null);
 for(const value of [0,'0','"0"'])assert.equal(parse(value),0);
 assert.equal(parse(' 2 '),2);
});
test('negative, fractional, overflow and non-count input are rejected',()=>{
 for(const value of [false,-1,2.5,'1e2','12.0','sin datos','2147483648',{}])
   assert.throws(()=>parse(value),/entero no negativo/);
});
test('manual creation, edits and importer do not coerce missing evidence to zero',()=>{
 const api=readFileSync(new URL('../app/api/sostenibilidad/inspecciones/route.ts',import.meta.url),'utf8');
 assert.match(api,/parseInspectionReportFindings\(values\[columns.hallazgos_count\]\)/);
 assert.match(api,/hasOwnProperty.call\(body, 'hallazgos_count'\)/);
 assert.match(api,/if \(row.hallazgos_count === null\) delete payload.hallazgos_count/);
 assert.doesNotMatch(api,/hallazgos_count: Number\([^\n]*\|\| 0\)/);
 for(const path of ["components/sostenibilidad/inspeccion-modal.tsx","components/sostenibilidad/inspeccion-externa-modal.tsx"]){
  const form=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  assert.doesNotMatch(form,/hallazgos_count: (?:0|z\.coerce)/);
  assert.match(form,/hallazgos_count: ''/);
 }
});
