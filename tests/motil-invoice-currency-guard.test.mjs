import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { confirmedInvoiceCurrency, isInvoiceCurrency } from '../lib/procurement/invoice-currency.mjs';

test('a document must supply its own usable code; neither null nor XXX implies CLP',()=>{
  for(const x of [undefined,null,'',' ','CL','CLP1',{},123,'XXX',' xxx ','CL P']) assert.equal(confirmedInvoiceCurrency(x),null);
  assert.equal(confirmedInvoiceCurrency(' usd '),'USD');
  assert.equal(confirmedInvoiceCurrency('CLF'),'CLF');
  assert.equal(isInvoiceCurrency('clp'),false);
});

test('both invoice entry paths verify the org-scoped OC before mutation; no UI prefill',()=>{
  for(const [packageName,action,nextWrite] of [['supplier-control','create_invoice',".from('procurement_supplier_invoices').insert"],['operational-pipeline','create_supplier_invoice','context.supabase.rpc(rpcName']]){
    const path='app/api/procurement/'+packageName+'/route.ts';
    const source=readFileSync(path,'utf8').split("if (action === '"+action+"')")[1];
    assert.match(source,/confirmedInvoiceCurrency\(body\.currency\)/,path);
    assert.match(source,/\.eq\('organization_id', context.organizationId\)\.eq\('id', body.orderId\)/,path);
    assert.ok(source.indexOf('invoiceCurrency !== currencyOrder.currency')<source.indexOf(nextWrite),path);
    assert.doesNotMatch(source,/body\.currency \|\| 'CLP'/,path);
  }
  for(const path of ['app/dashboard/compras/control-proveedores/page.tsx','components/procurement/progressive-invoice-workflow.tsx']){
    const source=readFileSync(path,'utf8');
    assert.match(source,/\[documentCurrency, setDocumentCurrency\] = useState\(''\)/);
    assert.match(source,/currency: enteredCurrency/);
  }
});
