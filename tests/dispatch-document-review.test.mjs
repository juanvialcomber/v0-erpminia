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
test('opens the local review before any explicit storage action',()=>{
  const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
  const page=read('../app/dashboard/produccion/despachos/page.tsx');
  assert.match(page,/<DispatchDocumentReview\s*\/>/);
  const ui=read('../components/production/dispatch-document-review.tsx');
  assert.match(ui,/parseDispatchReview\(document\)/);
  assert.match(ui,/No acredita guía, patente, ticket de pesaje ni entrega/);
  assert.doesNotMatch(ui,/localStorage|sessionStorage|indexedDB|supabase/i);
  assert.match(ui,/período según filas/);
});

test('persistence is restricted to admin with production module, exact tenant and immutable content',()=>{
 const api=readFileSync(new URL('../app/api/produccion/despachos/cotejos/route.ts',import.meta.url),'utf8');
 assert.match(api,/await requireAdmin\(request\)/);
 assert.match(api,/admin\.organizationId!==scope\.organizationId/);
 assert.match(api,/requireModuleAccess\(request,MODULE_KEYS\.PROD_OPERACIONES,write\)/);
 assert.match(api,/despacho-cotejos-v1\/\$\{scope\.organizationId\}/);
 assert.match(api,/upsert:false/);
 assert.doesNotMatch(api,/production_concentrate_shipments|\.rpc\(/);
 assert.match(api,/Cache-Control':'private, no-store/);
});
