import test from 'node:test';
import assert from 'node:assert/strict';
import {financeLaudusCaseHref,financeConciliationReturnHref,focusLaudusInvoice} from '../lib/finance/laudus-case-navigation.mjs';

const uuid='12345678-1234-1234-1234-123456789abc';
const before='period=2026-10&fuente=invoice&project='+uuid+'&estado=pending';
test('a case link retains exactly the validated review scope and returns to Conciliación',()=>{
  const link=financeLaudusCaseHref('invoice','49312',before+'&q=vendor-name&folio=55');
  const url=new URL(link,'https://motil.test');
  assert.equal(url.pathname,'/dashboard/finanzas/compras');
  assert.equal(url.hash,'#consulta-laudus');
  assert.equal(url.searchParams.get('facturaId'),'49312');
  assert.equal(url.searchParams.has('q'),false);
  assert.equal(url.searchParams.has('folio'),false);
  assert.equal(financeConciliationReturnHref(url.search),'/dashboard/finanzas/conciliacion-proyectos?'+before);
});
test('scope cannot invent an invoice/order or redirect to an arbitrary site',()=>{
  assert.equal(financeLaudusCaseHref('invoice','55%',before),null);
  assert.equal(financeLaudusCaseHref('accounting','49312',before),null);
  assert.equal(financeConciliationReturnHref('?volverPeriodo=2026-99&volverFuente=invoice&redirect=https://bad.test'),null);
  assert.equal(financeConciliationReturnHref('?volverPeriodo=2026-10&volverFuente=invoice&volverProyecto=not-uuid&volverEstado=bad'),'/dashboard/finanzas/conciliacion-proyectos?period=2026-10&fuente=invoice');
});
test('focus uses the exact native ID, never the first result or the shared folio',()=>{
  const other={id:'43000',number:'55'};
  const sought={id:'49312',number:'55'};
  assert.deepEqual(focusLaudusInvoice([other,sought],'49312'),{state:'found',selected:sought,others:[other]});
  assert.deepEqual(focusLaudusInvoice([other],'49312'),{state:'missing',selected:null,others:[other]});
  assert.deepEqual(focusLaudusInvoice([other,sought,sought],'49312'),{state:'ambiguous',selected:null,others:[other]});
  assert.deepEqual(focusLaudusInvoice([other,sought],''),{state:'all',selected:null,others:[other,sought]});
});
