import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {invoiceOperationalDecision,invoiceTreasuryDecision,invoiceDossierHref} from '../lib/finance/native-invoice-decision.mjs';

const today='2026-12-18';
const base={id:'invoice-a',invoice_number:'42',order_id:'order-a',currency:'CLP',status:'matched'};
const match={invoice_id:'invoice-a',order_id:'order-a',order_number:'OC-1',currency:'CLP',match_status:'matched',line_count:2,matched_line_count:2,pending_receipt_line_count:0};
const approved={...base,status:'approved',approval_basis:'matched',approved_for_payment_by:'profile',approved_for_payment_at:'2026-12-12T12:00:00Z'};
const operational=invoiceOperationalDecision(approved,match,[],false);
const payable={id:'payable-a',invoice_id:'invoice-a',currency:'CLP',approved_exact:'18000',paid_exact:'0',outstanding_exact:'18000',due_date:today,status:'open'};
const payment={id:'paid-1',payable_id:'payable-a',currency:'CLP',amount_exact:'18000',payment_date:today,payment_reference:'REF-1',reconciliation_reference:null,reconciled_at:null};
const request={id:'request-a',payable_id:'payable-a',currency:'CLP',amount_exact:'18000',status:'approved',executed_at:null,
  created_by:'creator',required_signatures:2,requested_payment_date:today};
const signatures=['first','second'].map(signer_id=>({request_id:request.id,signer_id,decision:'approved'}));
const pay=(a=payable,b=[],c=[],d=[],ops=operational)=>invoiceTreasuryDecision(ops,a,b,c,d,today);

test('one operational decision for the exact invoice, never the other invoice on its order',()=>{
  assert.equal(invoiceOperationalDecision(base,match,[],false).decision.key,'approval');
  assert.equal(invoiceOperationalDecision(base,{...match,order_id:'other'},[],false).decision.key,'unverified');
  assert.equal(invoiceOperationalDecision(base,{...match,invoice_id:'invoice-b'},[],false).decision.key,'unverified');
  assert.equal(invoiceOperationalDecision(base,match,[{invoice_id:'invoice-b',status:'open',exception_type:'tax'}],false).decision.key,'approval');
  assert.equal(invoiceOperationalDecision(base,match,[{invoice_id:'invoice-a',status:'open',exception_type:'tax'}],false).decision.key,'exception');
  const pending={...match,match_status:'pending_receipt',matched_line_count:1,pending_receipt_line_count:1};
  assert.equal(invoiceOperationalDecision(base,pending,[],false).decision.key,'receipt');
  assert.equal(invoiceOperationalDecision(base,pending,[],true).decision.key,'service');
  const rejected={...base,status:'rejected'};
  assert.equal(invoiceOperationalDecision(rejected,match,[],false,true).decision.key,'closed');
  assert.equal(invoiceOperationalDecision({...base,invoice_number:'UAT-TEST'},match,[],false),null);
  assert.match(invoiceDossierHref('invoice-a'),/\/finanzas\/pagos\/factura\/invoice-a$/);
});

test('approval and a matching signed request do not make a payment',()=>{
  assert.equal(operational.decision.key,'treasury');
  assert.equal(pay().key,'review_plan');
  assert.equal(pay(payable,[],[request],signatures).key,'ready');
  assert.equal(pay(payable,[],[request],[signatures[0],signatures[0]]).key,'review_plan');
  assert.equal(pay(payable,[],[request],[signatures[0],{...signatures[1],signer_id:'creator'}]).key,'review_plan');
  assert.equal(pay(payable,[],[{...request,executed_at:'2026-12-15T12:00:00Z'}],signatures).key,'review_plan');
  assert.equal(pay({...payable,due_date:null}).key,'due');
  const unproved=invoiceOperationalDecision({...approved,approval_basis:null},match,[],false);
  assert.equal(pay(payable,[],[request],signatures,unproved).key,'unverified');
});

test('verified movement, partial, reconciliation and currency never collapse to the same status',()=>{
  const paid={...payable,paid_exact:'18000',outstanding_exact:'0',status:'paid'};
  assert.equal(pay(paid,[payment]).key,'paid_recorded');
  assert.deepEqual(pay(paid,[payment]).amounts,{approved:'18000',paid:'18000',outstanding:'0'});
  const reconciled={...payment,reconciled_at:'2026-12-18T17:00:00Z',reconciliation_reference:'BANCO-7'};
  assert.equal(pay(paid,[reconciled]).key,'reconciled');
  assert.equal(pay(paid,[{...payment,payment_reference:null}]).key,'unverified');
  assert.equal(pay(paid,[{...payment,payment_date:'2026-12-19'}]).key,'unverified');
  assert.equal(pay(paid,[{...payment,payable_id:'payable-b'}]).key,'unverified');
  assert.equal(pay(paid,[payment,payment]).key,'unverified');
  assert.equal(pay(paid,[
    {...payment,amount_exact:'10000',payment_reference:'DB-27'},
    {...payment,id:'paid-2',amount_exact:'8000',payment_reference:' db-27 '},
  ]).key,'unverified');
  assert.equal(pay(paid,[]).key,'unverified');
  assert.equal(pay({...payable,currency:'USD'}).amounts,null);
  const usd=invoiceOperationalDecision({...approved,currency:'USD'},match,[],false);
  assert.equal(pay({...payable,currency:'USD'},[],[],[],usd).amounts,null);
  const partial={...payable,paid_exact:'5000',outstanding_exact:'13000',status:'partially_paid'};
  assert.equal(pay(partial,[{...payment,amount_exact:'5000'}]).key,'partial');
});

test('API protects exact identity and keeps payment data in Finanzas',()=>{
  const read=p=>readFileSync(p,'utf8');
  const finance=read('app/api/finance/payables/invoice-dossier/route.ts');
  assert.match(finance,/MODULE_KEYS\.FIN_FINANZAS/);
  assert.match(finance,/\.eq\('id',invoiceId\)\.eq\('order.organization_id',org\)/);
  assert.match(finance,/\.eq\('order.intake.evidence_scope','operational'\)/);
  assert.match(finance,/\.eq\('invoice_id',invoiceId\)\.maybeSingle\(\)/);
  assert.match(finance,/\.eq\('payable_id',payable.id\)/);
  assert.doesNotMatch(finance,/function (PATCH|DELETE)|\.insert\(|\.update\(|\.from\('laudus|record_supplier_payment/);
  const procurement=read('app/api/procurement/operational-pipeline/route.ts');
  assert.match(procurement,/caseDecision,canOpenFinance/);
  assert.doesNotMatch(procurement,/invoiceTreasuryDecision|procurement_supplier_payments|finance_payment_request_signatures/);
  const ui=read('components/dashboard/native-invoice-dossier-page.tsx');
  assert.match(ui,/data\?\.operational\?\.invoiceId===invoiceId\.toLowerCase\(\)/);
  assert.match(ui,/exact.canOpenProcurement/);
});
