import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stockOpeningEvidence} from '../lib/bodega/stock-opening-evidence.mjs';
const counts={total:10,withoutWarehouse:10,withoutBin:10,withoutCountDate:10,unassignedZero:8,unassignedPositive:2};
const pos=(id,quantity)=>({id,part_code:'SKU'+id,part_name:'Material',quantity_on_hand:quantity,updated_at:null});
test('positive unassigned balance is disclosed separately from zero records, never allocated',()=>{
 const e=stockOpeningEvidence(counts,[pos('a','1'),pos('b',2)],25);
 assert.deepEqual(e.positiveRows.map(r=>r.quantity),[1,2]);assert.equal(e.readOnly,true);
 assert.equal(e.unassignedZero,8);assert.equal(e.positiveRowsTruncated,false);
 assert.equal('warehouse' in e.positiveRows[0],false);
});
test('unknown, inconsistent or incomplete source cannot become a zero metric',()=>{
 assert.throws(()=>stockOpeningEvidence({...counts,total:null},[],25));
 assert.throws(()=>stockOpeningEvidence({...counts,unassignedZero:9},[pos('a',1),pos('b',2)],25));
 assert.throws(()=>stockOpeningEvidence(counts,[pos('a',1)],25));
 assert.throws(()=>stockOpeningEvidence(counts,[pos('a',1),pos('b',0)],25));
 const e=stockOpeningEvidence(counts,[pos('a',1)],1);assert.equal(e.positiveRowsTruncated,true);
});
test('opening panel reads exact scoped stock without mutating or implying physical count',()=>{
 const api=readFileSync('app/api/bodega/location-evidence/route.ts','utf8');
 const ui=readFileSync('app/dashboard/bodega/conciliar/ubicaciones/page.tsx','utf8');
 assert.match(api,/from\('warehouse_stock'\).select\('id',\{count:'exact',head:true\}\).eq\('organization_id',org\)/);
 assert.match(api,/\.is\('warehouse_id',null\).gt\('quantity_on_hand',0\)/);
 assert.match(api,/results\.some\(r=>r.error\|\|r.count===null\)/);
 assert.doesNotMatch(api,/\.(insert|update|upsert|delete|rpc)\(/);
 assert.match(ui,/El saldo cero registrado no certifica/);assert.match(ui,/no se puede atribuir a Central/);
});
