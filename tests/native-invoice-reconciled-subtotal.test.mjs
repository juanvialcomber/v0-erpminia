import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { transpileTypeScript } from './helpers/transpile-typescript.mjs';
import {Script} from 'node:vm';

const source=readFileSync(new URL('../components/dashboard/native-invoice-dossier-page.tsx',import.meta.url),'utf8');
const dossier=readFileSync(new URL('../app/api/finance/payables/invoice-dossier/route.ts',import.meta.url),'utf8');
const at='2026-12-21T12:00:00.000Z';
const move=(id,amountClp,reconciledAt=at)=>({id,amountClp,reconciledAt});
function subtotal(rows){
  const fn=source.match(/^function reconciledSubtotalClp\([\s\S]+?^}/m)?.[0];
  assert.ok(fn,'La ficha debe calcular el subtotal');
  return new Script(transpileTypeScript(fn)+'\nreconciledSubtotalClp(rows)').runInNewContext({rows},{timeout:1000});
}

test('la ficha suma CLP exactos más allá del entero seguro',()=>{
  assert.equal(subtotal([move('a','9007199254740993'),move('b','7')]),9007199254741000n);
});
test('cero confirmado no equivale a evidencia faltante',()=>{
  assert.equal(subtotal([]),0n);
  assert.equal(subtotal([move('a','0')]),0n);
  assert.equal(subtotal(undefined),null);
});
test('montos inválidos, fechas inválidas e IDs duplicados no producen subtotal',()=>{
  for(const rows of [[move('a','7'),move('a','8')],[move('a','1.50')],[move('a','-1')],[move('a',7)],[move('a','7','no-date')],[null],Array.from({length:201},(_,i)=>move(String(i),'1'))])assert.equal(subtotal(rows),null);
});
test('solo concilia movimientos verificados de la factura exacta; pagos y saldo siguen en su tarjeta',()=>{
  assert.match(source,/subtotalClp=reconciledSubtotalClp\(exact\?\.reconciledMovements\)/);
  assert.match(source,/data\?\.operational\?\.invoiceId===invoiceId\.toLowerCase\(\)/);
  assert.match(source,/Subtotal conciliado:[\s\S]+subtotalClp===null\?'No disponible'/);
  assert.match(source,/<MotilInvoiceDecisionCard operational=\{exact\.operational\} treasury=\{exact\.treasury\}/);
  assert.match(dossier,/if\(payment\.reconciled_at===null\)continue/);
  assert.match(dossier,/pendingReconciliation,reconciledMovements:write\?\[\]:selectReconciledMovements\(payments,payable,invoiceId\)/);
});
