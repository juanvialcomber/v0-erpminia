import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {parseDispatchReview} from '../lib/production/dispatch-document-review.mjs';
const row=(options={})=>({date:'2026-05-08',lot:'T-01',sourceRow:10,originWetKg:28030,destinationWetKg:27960,...options});
const parse=(rows)=>parseDispatchReview(JSON.stringify({format:'motil-despacho-cotejo-v1',sourceFile:'Fixture.xlsx',sourceSheet:'Hoja',receiver:'Receptor de prueba',rows}));
test('compares exact kg and only returns review fields',()=>{
  const [result]=parse([row({delivered:true,guide:22})]).rows;
  assert.equal(result.differenceKg,-70);
  assert.equal('delivered' in result,false);
  assert.equal('guide' in result,false);
});
test('rejects duplicate lot/date and duplicate source rows as a batch',()=>{
  assert.throws(()=>parse([row(),row({lot:'t-01',sourceRow:11})]),/repetidos/);
  assert.throws(()=>parse([row(),row({lot:'T-02'})]),/repetidos/);
});
test('rejects invalid dates, missing weights and non-integer kg',()=>{
  for(const x of [row({date:'2026-02-30'}),row({destinationWetKg:0}),row({originWetKg:'28030'}),row({originWetKg:28030.4})])
    assert.throws(()=>parse([x]),/formato/);
  assert.throws(()=>parseDispatchReview('a'.repeat(131073)),/grande/);
});
test('opens the review on Despachos without API or persistence',()=>{
  const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
  const page=read('../app/dashboard/produccion/despachos/page.tsx');
  assert.match(page,/<DispatchDocumentReview\s*\/>/);
  const ui=read('../components/production/dispatch-document-review.tsx');
  assert.match(ui,/parseDispatchReview\(await file.text\(\)\)/);
  assert.match(ui,/No acredita guía, patente, ticket de pesaje ni entrega/);
  assert.doesNotMatch(ui,/fetch\(|localStorage|sessionStorage|indexedDB|supabase/i);
});
