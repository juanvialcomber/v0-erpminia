import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FINANCE_NATIVE_ACTION_PROMPT,FINANCE_NATIVE_ACTIONS_HREF,financeNativeActionLink,financeNativeActionsAnswer,isFinanceNativeActionsQuestion} from '../lib/intelligence/finance-native-actions.mjs';

test('assistant exposes the native workspace without case guessing or executing a transaction',()=>{
  assert.equal(isFinanceNativeActionsQuestion(FINANCE_NATIVE_ACTION_PROMPT),true);
  assert.equal(isFinanceNativeActionsQuestion('Acciones de tesorería en MOTIL'),true);
  assert.equal(isFinanceNativeActionsQuestion('¿Qué puedo resolver de la factura 55 en MOTIL?'),false);
  assert.equal(isFinanceNativeActionsQuestion('Paga las obligaciones en MOTIL'),false);
  const source='motil_finance_native_actions';
  assert.equal(financeNativeActionLink({source,href:FINANCE_NATIVE_ACTIONS_HREF})?.label,'Abrir acciones en MOTIL');
  assert.equal(financeNativeActionLink({source,href:FINANCE_NATIVE_ACTIONS_HREF+'-otra'}),null);
  assert.match(financeNativeActionsAnswer(),/No copies un saldo histórico/);
  const runtime=readFileSync('lib/intelligence/operational-domain-assistant.ts','utf8');
  assert.ok(runtime.indexOf('route.requiresExplicitAuthorization')<runtime.indexOf('isFinanceNativeActionsQuestion(args.exactPilotQuestion)'));
});

test('the native action calls keep evidence first, no automatic date or amount, and do not assume CLP',()=>{
  const page=readFileSync('app/dashboard/finanzas/pagos/page.tsx','utf8');
  const route=readFileSync('app/api/finance/payables/route.ts','utf8');
  assert.match(page,/id="acciones-motil"/);
  assert.match(page,/if \(unreconciled\.length\)[\s\S]*else if \(dueMissing\.length\)/);
  assert.match(page,/canOpenProcurement\?'\/dashboard\/compras\/facturas':'\/dashboard\/traspasos'/);
  assert.match(page,/const openPay[^\n]+setPaymentAmount\(''\); setPaymentDate\(''\)/);
  assert.match(page,/proofChecked:paymentProofChecked/);
  const write=route.split("if (action === 'record_payment')")[1];
  assert.match(write,/proofChecked!==true\|\|!reference/);
  assert.match(write,/body\.paymentDate>currentChileDate\(\)/);
  assert.match(write,/isInvoiceCurrency\(payableForPayment\.currency\)/);
  assert.match(write,/p_reference: reference/);
  assert.ok(write.indexOf("proofChecked!==true")<write.indexOf("record_supplier_payment_v2"));
});
