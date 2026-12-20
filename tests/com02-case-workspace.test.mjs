import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {com02CaseHref,com02CaseReferences} from '../lib/procurement/com02-case-reference.mjs';

test('a review link only preserves separately validated reference numbers',()=>{
  assert.deepEqual(com02CaseReferences(' VC-000042 ',' OC-MOTIL/24 '),{folio:'42',oc:'OC-MOTIL/24'});
  assert.equal(com02CaseHref('VC-000042','OC-MOTIL/24'),'/dashboard/piloto-com02?folio=42&oc=OC-MOTIL%2F24');
  assert.equal(com02CaseHref('VC-000042',null),'/dashboard/piloto-com02?folio=42');
  assert.equal(com02CaseHref(null,'OC-42'),'/dashboard/piloto-com02?oc=OC-42');
  assert.equal(com02CaseHref(['42','43'],'OC-42&tenant=other'),'/dashboard/piloto-com02');
  assert.equal(com02CaseHref('42#secret','https://attacker.example'),'/dashboard/piloto-com02');
});
test('opening a link prefills only; edits clear the previous results and each read needs its own permission',()=>{
  const view=readFileSync('components/operations/com02-case-workspace.tsx','utf8');
  const proxy=readFileSync('proxy.ts','utf8');
  assert.match(proxy,/prefix: '\/dashboard\/piloto-com02', modules: \['bodega_inventario', 'fin_compras'\]/);
  assert.match(view,/const \[submitted,setSubmitted\]=useState<Com02CaseReferences\|null>\(null\)/);
  assert.match(view,/setSubmitted\(null\)/);
  assert.match(view,/canWarehouse \? <Com02PilotReview/);
  assert.match(view,/canPurchasing \? <Com02ReceiptReview/);
  assert.match(view,/Solo incluye tus referencias; no comparte registros ni concede acceso/);
  assert.doesNotMatch(view,/localStorage|sessionStorage|\.rpc\(|method:\s*['"]POST/);
});
