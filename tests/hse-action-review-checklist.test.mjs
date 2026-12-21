import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { actionableHseDate, hseReviewChecklist } from '../lib/hse/action-review-checklist.mjs';
const byLabel=(kind,row,label)=>hseReviewChecklist(kind,row).find(x=>x.label===label);
test('calendar-only date is not moved by timezone, invalid dates remain unknown',()=>{
 assert.equal(actionableHseDate('2026-12-21'),'21-12-2026');
 assert.equal(actionableHseDate('2026-02-30'),null);
 assert.equal(actionableHseDate('2026-12-21T00:30:00'),null);
 assert.ok(actionableHseDate('2026-12-21T01:00:00Z').startsWith('20'));
});
test('a scheduled inspection with zero findings does not establish it was performed',()=>{
 const row={scheduled_date:'2026-12-21',actual_date:null,findings_count:0,notes:'S/I',scope:'Taller'};
 assert.equal(byLabel('inspection',row,'Fecha realizada').present,false);
 assert.equal(byLabel('inspection',row,'Notas de la inspección').present,false);
 assert.equal(byLabel('inspection',row,'Alcance o área registrada').present,true);
});
test('incident and risk only acknowledge stated fields, not compliance or a different owner',()=>{
 assert.equal(byLabel('incident',{location:'Planta',reported_by:'alguien'},'Responsable asignado').present,false);
 assert.equal(byLabel('incident',{location:'Planta'},'Ubicación reportada').present,true);
 assert.equal(byLabel('risk',{next_review_date:'2027-01-02',current_controls:' -- '},'Fecha de última revisión').present,false);
 assert.equal(byLabel('risk',{current_controls:' -- '},'Control descrito').present,false);
});
test('review stays in the existing scoped workspace without mutation',()=>{
 const s=readFileSync(new URL('../app/dashboard/sostenibilidad/prevencion-riesgos/acciones/[kind]/[id]/page.tsx',import.meta.url),'utf8');
 assert.match(s,/api\/actions\/hse-record/);
 assert.match(s,/no acredita cumplimiento ni cierre/);
 assert.match(s,/Ubicación o área no equivale a faena validada/);
 assert.doesNotMatch(s,/method:\s*['"](?:POST|PATCH|PUT|DELETE)/);
});
