import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {invoiceTreasuryDecision} from '../lib/finance/native-invoice-decision.mjs';
import {exactInvoiceReconciliation,invoiceReconciliationInput} from '../lib/finance/invoice-reconciliation-action.mjs';

const today='2026-12-18';
const ids=[1,2,3].map(n=>'00000000-0000-4000-8000-00000000000'+n);
const op={invoiceId:'invoice',invoiceCurrency:'CLP',decision:{key:'treasury'},evidence:{approval:'matched'}};
const payable={id:'ap',invoice_id:'invoice',currency:'CLP',approved_exact:'18000.00',paid_exact:'10000.00',outstanding_exact:'8000.00',status:'partially_paid',due_date:today};
const movement={id:ids[0],payable_id:'ap',currency:'CLP',amount_exact:'10000.00',payment_date:today,payment_reference:'MOV-01',reconciliation_reference:null,reconciled_at:null};
const eligible=(debt=payable,payments=[movement],invoice=op)=>exactInvoiceReconciliation(invoice,invoiceTreasuryDecision(invoice,debt,payments,[],[],today),debt,payments);

test('verified partial and full CLP movements can be reconciled without implying another payment',()=>{
  assert.deepEqual(eligible(),[{id:ids[0],date:today,amountClp:'10000'}]);
  const debt={...payable,paid_exact:'18000',outstanding_exact:'0',status:'paid'};
  const other={...movement,id:ids[1],amount_exact:'8000',payment_reference:'MOV-02',payment_date:'2026-12-12'};
  assert.deepEqual(eligible(debt,[movement,other]).map(p=>p.id),[ids[1],ids[0]]);
  assert.deepEqual(eligible(debt,[{...movement,reconciled_at:'2026-12-18T18:00:00Z',reconciliation_reference:'BANK'},other]).map(p=>p.id),[ids[1]]);
});

test('unverified currency, record, approval, reference or status cannot offer reconciliation',()=>{
  for(const rows of [[{...movement,payable_id:'else'}],[{...movement,payment_reference:null}],[{...movement,payment_date:'2026-12-19'}],
    [{...movement,id:'unknown'}],[movement,movement],[{...movement,reconciled_at:'2026-12-18T18:00:00Z'}]])assert.deepEqual(eligible(payable,rows),[]);
  for(const debt of [{...payable,status:'paid'},{...payable,currency:'USD'},{...payable,invoice_id:'other'},{...payable,outstanding_exact:'7000'}])
    assert.deepEqual(eligible(debt),[]);
  assert.deepEqual(eligible(payable,[movement],{...op,evidence:{approval:null}}),[]);
  assert.deepEqual(eligible({...payable,currency:'USD'},[{...movement,currency:'USD'}],{...op,invoiceCurrency:'USD'}),[]);
});

test('an explicit confirmation, exact movement id, and clean documented reference are required',()=>{
  const verified={paymentId:ids[0],bankReference:'  BANCO-57  ',confirmed:true};
  assert.deepEqual(invoiceReconciliationInput(verified),{paymentId:ids[0],bankReference:'BANCO-57'});
  for(const value of [null,{...verified,paymentId:'MOV-01'},{...verified,confirmed:false},{...verified,bankReference:'x\n'},{...verified,bankReference:' '},
    {...verified,bankReference:'UAT-only'},{...verified,bankReference:'X'.repeat(241)},{...verified,amount:99},{...verified,organizationId:ids[1]}])
    assert.equal(invoiceReconciliationInput(value),null);
});

test('only Finanzas with edit rights can reconcile a verified movement of this invoice',()=>{
  const route=readFileSync('app/api/finance/payables/invoice-dossier/route.ts','utf8');
  assert.match(route,/requireModuleAccess\(request,MODULE_KEYS\.FIN_FINANZAS,write\)/);
  assert.match(route,/readDossier\(request,true\)/);
  assert.match(route,/pendingReconciliation\.some\(p=>p\.id===input\.paymentId\)/);
  assert.match(route,/p_organization_id:dossier\.context\.organizationId,p_payment_id:input\.paymentId/);
  assert.match(route,/reconcile_supplier_payment_v2/);
  assert.doesNotMatch(route,/record_supplier_payment|approve_payment|legal_notifications|\.from\('laudus/);
  const purchases=readFileSync('app/api/procurement/operational-pipeline/route.ts','utf8');
  assert.doesNotMatch(purchases,/pendingReconciliation|invoiceReconciliationInput|reconcile_supplier_payment/);
});
