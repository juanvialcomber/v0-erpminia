import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {exactCountTarget} from '../lib/bodega/count-target.mjs';

const a={canonical_product_id:'a',laudus_quantity:7};
const b={canonical_product_id:'b',laudus_quantity:3};
test('only an authorized and exact single-product target can open the blank form',()=>{
 assert.equal(exactCountTarget('a',true,[a],null),a);
 for(const args of [['a',false,[a],null],['a',undefined,[a],null],['a',true,[a,b],null],['a',true,[b],null],['a',true,[],null],['a',true,[a],'a'],[null,true,[a],null]]) assert.equal(exactCountTarget(...args),null);
});
test('target opening resets quantity, evidence, confirmation and never submits',()=>{
 const page=readFileSync('app/dashboard/bodega/conteo-motil/page.tsx','utf8');
 const open=page.slice(page.indexOf('function openCount'),page.indexOf('async function submit'));
 assert.match(open,/setQuantity\(''\)/); assert.match(open,/setEvidence\(''\)/); assert.match(open,/setConfirmed\(false\)/);
 assert.match(open,/exactCountTarget\(targetProductId, data\?\.canCount, data\?\.products, openedTarget.current\)/);
 assert.doesNotMatch(open,/submit\(|fetch\(|setQuantity\(product\.laudus/);
 assert.match(page,/setQuantity\(event.target.value\); setConfirmed\(false\)/);
 assert.match(page,/disabled=\{!confirmed \|\| !quantity.trim\(\) \|\| saving \|\| preparingEvidence\}/);
 assert.match(page,/Guardar registra evidencia, no modifica existencias/);
});
test('exceptions show all warehouse codes by default ahead of secondary registry',()=>{
 const page=readFileSync('app/dashboard/bodega/conciliar/ubicaciones/page.tsx','utf8');
 assert.match(page,/\[warehouse,setWarehouse\]=useState\('all'\)/);
 assert.ok(page.indexOf('<WarehouseExceptions/>')<page.indexOf('<StockOpeningReview/>'));
 assert.ok(page.indexOf('Saldos negativos por bodega')<page.indexOf('Maestro de bodegas ·'));
 assert.match(page,/warehouse==='all'\|\|r.warehouseCode===warehouse/);
 assert.match(page,/No se interpreta un fallo de lectura como ausencia de conteo o Kardex/);
});
