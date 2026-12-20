import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {assessMineProgramEvidence} from '../lib/production/minas-program-evidence.mjs';

const day='2026-12-17';
const approved={state:'approved',code:'QA-DIC',start:'2026-12-01',end:'2026-12-31'};
const approvedLine={code:'QA-DIC',periodStart:approved.start,periodEnd:approved.end,
 sourceReference:'Hoja de prueba, fila 8',source:{file:'programa-qa.xlsx',sha256:'a'.repeat(64),periodStart:approved.start,periodEnd:approved.end}};

test('each mine needs its own unique backed approval for the same period',()=>{
 assert.equal(assessMineProgramEvidence(day,approved,approvedLine),'approved_monthly');
 assert.equal(assessMineProgramEvidence(day,approved,null),'line_missing');
 assert.equal(assessMineProgramEvidence(day,approved,{...approvedLine,code:'OTHER'}),'conflict');
 assert.equal(assessMineProgramEvidence('2026-11-30',approved,approvedLine),'period');
 assert.equal(assessMineProgramEvidence(day,approved,{...approvedLine,sourceReference:' '}),'source_missing');
 assert.equal(assessMineProgramEvidence(day,approved,{...approvedLine,source:{...approvedLine.source,sha256:'z'.repeat(64)}}),'source_missing');
 assert.equal(assessMineProgramEvidence(day,approved,{...approvedLine,source:{...approvedLine.source,periodEnd:'2026-12-30'}}),'source_missing');
});

test('draft, conflicting, absent and unavailable evidence never becomes approved on screen',()=>{
 assert.equal(assessMineProgramEvidence(day,{...approved,state:'received'},approvedLine),'received');
 for(const state of ['missing','conflict','unavailable'])
  assert.equal(assessMineProgramEvidence(day,{...approved,state},approvedLine),state);
 assert.equal(assessMineProgramEvidence(null,approved,approvedLine),'no_closure');
 assert.equal(assessMineProgramEvidence('2026-02-30',approved,approvedLine),'no_closure');
});

test('the Minas daily endpoint does not report spreadsheet ratios as official compliance',()=>{
 const route=readFileSync(new URL('../app/api/produccion/minas/daily/route.ts',import.meta.url),'utf8');
 const page=readFileSync(new URL('../app/dashboard/produccion/minas/page.tsx',import.meta.url),'utf8');
 assert.match(route,/referenceRatio:comparison\.compliance,compliance:null/);
 assert.match(page,/<MinasProgramEvidence day=\{data.selectedDate\} mines=\{data.mines\} program=\{data.selectedProgram\}/);
 assert.doesNotMatch(page,/row\.compliance|aria-label=\{'Cumplimiento al corte/);
});
