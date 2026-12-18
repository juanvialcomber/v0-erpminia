import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildMotilPaymentHandoff} from '../lib/finance/motil-payment-handoff.mjs';

const invoice=(id='a',status='matched',other={})=>({id,invoice_number:'M-'+id,order_id:'oc-a',status,replaces_invoice_id:null,...other});
const match=(id='a',status='matched',other={})=>({invoice_id:id,order_id:'oc-a',order_number:'OC-A',currency:'CLP',match_status:status,line_count:2,matched_line_count:2,pending_receipt_line_count:0,...other});
const exception=(type='unit_price')=>({invoice_id:'a',exception_type:type,status:'open'});
const stage=(inv,summary,exceptions=[])=>buildMotilPaymentHandoff([inv],summary,exceptions)[0]?.stage;

test('verified match is still pending human approval, never authorized or paid',()=>{
  const [row]=buildMotilPaymentHandoff([invoice()],[match()],[]);
  assert.equal(row.stage,'approval');
  assert.equal(row.owner,'Compras');
  assert.match(row.detail,/Todavía requiere aprobación humana/);
  assert.equal(stage(invoice('a','approved'),[match()]),undefined);
  assert.equal(stage(invoice('a','matched',{invoice_number:'UAT-x'}),[match()]),undefined);
});

test('receipt, non-receipt exceptions and unknown evidence stay distinct',()=>{
  const waiting=match('a','pending_receipt',{pending_receipt_line_count:1});
  assert.equal(stage(invoice('a','pending_match'),[waiting],[exception('missing_receipt')]),'receipt');
  assert.equal(stage(invoice('a','pending_match'),[waiting],[exception()]),'exception');
  assert.equal(stage(invoice(),[match('a','currency_mismatch')]),'exception');
  assert.equal(stage(invoice(),[match('a','matched',{currency:null})]),'unverified');
  assert.equal(stage(invoice(),[match('a','matched',{order_id:'other'})]),'unverified');
  assert.equal(stage(invoice(),[match(),match()]),'unverified');
  assert.equal(stage(invoice(),[]),'unverified');
  assert.equal(stage(invoice('a','pending_match'),[match()]),'unverified');
  assert.equal(stage(invoice(),[match()], [exception('missing_receipt')]),'unverified');
});

test('replacement hides old rejected invoice only in the same verified order',()=>{
  const rejected=invoice('a','rejected');
  const correction=invoice('b','matched',{replaces_invoice_id:'a'});
  assert.deepEqual(buildMotilPaymentHandoff([rejected,correction],[match('b')],[]).map(row=>row.invoiceId),['b']);
  const differentOrder={...correction,order_id:'oc-z'};
  assert.equal(buildMotilPaymentHandoff([rejected,differentOrder],[match('b')],[])[0].stage,'correction');
});

test('first load is native only, scoped by exact operational link; historical evidence is on demand',()=>{
  const treasury=readFileSync('app/dashboard/finanzas/pagos/page.tsx','utf8');
  const route=readFileSync('app/api/finance/payables/route.ts','utf8');
  const actions=readFileSync('app/api/finance/payables/next-actions/route.ts','utf8');
  const purchasing=readFileSync('app/api/procurement/operational-pipeline/route.ts','utf8');
  const finance=readFileSync('app/dashboard/finanzas/page.tsx','utf8');
  assert.match(treasury,/useSWR\('\/api\/finance\/payables\?scope=motil', fetcher\)/);
  assert.match(treasury,/useSWR\(showHistory\?'\/api\/finance\/payables\?scope=laudus':null/);
  assert.ok(route.indexOf("if (scope === 'motil')")<route.indexOf(".from('laudus_purchase_invoice_payment_status_service_v1')"));
  assert.match(route,/operationalIds\.has\(row\.invoice_id\)/);
  assert.match(actions,/scopedOrderIds\(db,org\)/);
  assert.match(actions,/\.eq\('organization_id',org\)\.in\('invoice_id',ids\)/);
  assert.doesNotMatch(actions,/laudus_|\.rpc\(|export async function POST/i);
  assert.match(purchasing,/\.eq\('id',focus\)\.eq\('order.organization_id',org\)/);
  assert.match(purchasing,/\.eq\('order.intake.evidence_scope','operational'\)/);
  assert.match(treasury,/facturaMotil='\+encodeURIComponent\(row.invoiceId\)/);
  assert.ok(finance.indexOf('MOTIL · Operación diaria')<finance.indexOf('<FinanceHistoryPanel'));
});
