import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDispatchReview, summarizeDispatchReview } from '../lib/production/dispatch-document-review.mjs';
test('the Gantt projection is documentary only and uses dates inside the workbook evidence',()=>{
  const draft = JSON.stringify({format:'motil-despacho-cotejo-v1',sourceFile:'Informe julio.xlsx',sourceSheet:'Concentrado',receiver:'test',rows:[
    {date:'2026-06-30',lot:'X2',sourceRow:12,originWetKg:10000,destinationWetKg:9990},
    {date:'2026-06-08',lot:'X1',sourceRow:7,originWetKg:10000,destinationWetKg:9990},
  ]});
  assert.deepEqual(summarizeDispatchReview(parseDispatchReview(draft)),{sourceFile:'Informe julio.xlsx',sourceSheet:'Concentrado',firstDay:'2026-06-08',lastDay:'2026-06-30',lotRows:2});
});
test('summary reuses the authorized, integrity-checked route and does not send source records',()=>{
  const source=readFileSync(new URL('../app/api/produccion/despachos/cotejos/route.ts',import.meta.url),'utf8');
  assert.ok(source.indexOf('const a=await access(request,false)')<source.indexOf('if(summaryOnly){'));
  assert.match(source,/summary:summarizeDispatchReview\(outcome.review\)/);
  assert.match(source,/hash\(bytes\)!==expected/);
  const page=readFileSync(new URL('../app/dashboard/gerencia/avance-gantt/page.tsx',import.meta.url),'utf8');
  assert.match(page,/cotejos\?summary=1/);
  assert.match(page,/No acredita entregas/);
});
