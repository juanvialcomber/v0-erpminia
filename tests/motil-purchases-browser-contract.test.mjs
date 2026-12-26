import test from 'node:test';
import assert from 'node:assert/strict';
import contract from '../qa/playwright/purchases-contract.cjs';

const viewer={isAdmin:false,access:{fin_compras:'LEC'}};
const editor={isAdmin:false,access:{fin_compras:'ED'}};
const blocked={isAdmin:false,access:{fin_compras:'SR'}};
const admin={isAdmin:true,access:{}};
const fixture=()=>({canEdit:false,evidenceScope:{operationalOnly:true,excludedTestReceipts:3},canonical:{purchaseOrders:100,suppliers:7},operational:{intakeRequests:5,operationalOrders:4,receipts:3,invoices:2,accountsPayable:1,documents:8,openMatchExceptions:0}});
test('purchases QA separates read permission and edit permission without a write',()=>{
  assert.deepEqual([viewer,editor,blocked,admin].map(contract.allows),[true,true,false,true]);
  assert.deepEqual([viewer,editor,blocked,admin].map(contract.edits),[false,true,false,true]);
  assert.deepEqual(contract.checkPurchasesPayload(fixture(),viewer),['5 solicitudes registradas','4 OC operativas · 3 recepciones','0 excepciones de conciliación abiertas']);
  assert.throws(()=>contract.checkPurchasesPayload(fixture(),editor),/WRITE_PERMISSION/);
});
test('purchases QA rejects unknown, invalid and non-operational counts rather than substituting zero',()=>{
  const p=fixture();
  p.operational.receipts=null;
  assert.throws(()=>contract.checkPurchasesPayload(p,viewer),/OPERATIONAL_COUNT/);
  p.operational.receipts=-1;
  assert.throws(()=>contract.checkPurchasesPayload(p,viewer),/OPERATIONAL_COUNT/);
  p.operational.receipts=1;
  p.evidenceScope.operationalOnly=false;
  assert.throws(()=>contract.checkPurchasesPayload(p,viewer),/EVIDENCE_SCOPE/);
});
