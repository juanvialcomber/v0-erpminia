import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reportedStockSnapshot,REPORTED_STOCK_API} from '../lib/production/gerencia-reported-stock.mjs';

const cut='2026-12-20';
const fixture=(overrides={})=>({coverage:'partial_source_reported',asOfChileDate:'2026-12-28',stats:{cutoff:'2026-12-27'},stock:{cutoff:cut,source:'Canonical stock.xlsx',summary:{end:cut},plantStockTons:100.25,totalMineralStockTons:160.5,...overrides}});
test('stock preserves its independent source and cut, not the extraction date',()=>{
 assert.deepEqual(reportedStockSnapshot(fixture()),{cutoff:cut,source:'Canonical stock.xlsx',age:8,plant:100.25,total:160.5});
});
test('reported zero remains zero, absent and invalid values remain null',()=>{
 assert.equal(reportedStockSnapshot(fixture({plantStockTons:0})).plant,0);
 for(const invalid of [null,undefined,-1,NaN,Infinity,'40']){
  const result=reportedStockSnapshot(fixture({plantStockTons:invalid,totalMineralStockTons:invalid}));
  assert.equal(result.plant,null);assert.equal(result.total,null);
 }
});
test('a balance ending on an earlier date is not re-labeled as the current cutoff',()=>{
 const result=reportedStockSnapshot(fixture({summary:{end:'2026-12-19'}}));
 assert.equal(result.plant,null);assert.equal(result.total,160.5);
});
test('missing, invalid and future cuts fail closed',()=>{
 for(const data of [null,{},fixture({cutoff:'2026-12-29'}),fixture({cutoff:'2026-12-32'}),fixture({source:''}),{...fixture(),coverage:'other'}])assert.equal(reportedStockSnapshot(data),null);
});
test('Gerencia uses the existing authorized source endpoint only, with separate dates and no sum',()=>{
 assert.equal(REPORTED_STOCK_API,'/api/produccion/source-cutoff');
 const ui=readFileSync(new URL('../components/dashboard/minas-planta-board.tsx',import.meta.url),'utf8');
 assert.match(ui,/\[REPORTED_STOCK_API,organizationId,userId\]/);
 assert.match(ui,/!workspace&&<ReportedStock/);
 assert.match(ui,/day\(stock.cutoff\)/);
 assert.match(ui,/encodeURIComponent\(stock.cutoff\)/);
 assert.match(ui,/stockFigure\(stock.plant\)/);
 assert.match(ui,/stockFigure\(stock.total\)/);
 assert.match(ui,/no se suman ni equivalen a tratamiento/);
});

test('same-month stock flow uses actual opening, transport and consumption, not sums of closing snapshots',()=>{
 const m={start:'2026-12-01',end:cut,sourceCutoff:cut,openingTons:120,closingTons:100.25,transportTons:20,consumptionTons:39.75,adjustmentsTons:0,residualTons:0,balancedDays:20,expectedDays:20};
 const r=reportedStockSnapshot(fixture({monthToDate:m}));
 assert.deepEqual(r.monthFlow,{start:'2026-12-01',through:cut,opening:120,transport:20,consumption:39.75,adjustments:0,residual:0,balancedDays:20,expectedDays:20});
 for(const bad of [{start:'2026-12-02'},{end:'2026-12-19'},{sourceCutoff:'2026-12-25'},{expectedDays:19},{consumptionTons:null},{closingTons:100}]){
  assert.equal(reportedStockSnapshot(fixture({monthToDate:{...m,...bad}})).monthFlow,undefined);
 }
});
