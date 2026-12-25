import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlantStockTrace, stockTraceDates } from '../lib/production/plant-stock-trace.mjs';

const ds=stockTraceDates('2026-08-01','2026-08-06'), doc={ id:'stock-v1',hash:'verified-hash',file:'Stock-prueba.xlsx' };
const stock=(date,opening,receipts,consumption,closing,extra={})=>({
  date,opening,receipts,consumption,closing,documentId:doc.id,hash:doc.hash,sheet:'Semana de prueba',row:28,cells:'D25:D28',status:'reconciled',...extra,
});
const move=(date,amount,extra={})=>({date,amount,cutoff:'2026-08-06',state:'within_source_window',manualRows:0,...extra});
const stocks=[
  stock(ds[0],'35424.065','0','416','35008.065'),
  stock(ds[1],'35008.065','0','398','34610.065'),
  stock(ds[2],'34610.065','502.470','411','34701.535'),
  stock(ds[3],'34701.535','705.570','410','34997.105'),
  stock(ds[4],'34997.105','603.540','420','35180.645'),
  stock(ds[5],'35180.645','500.890','418','35263.535'),
];
const movements=['0','0','536.97','705.57','603.54','500.89'].map((n,i)=>move(ds[i],n));

test('same-day comparison localizes one discrepancy while stock arithmetic still closes',()=>{
 const x=buildPlantStockTrace(ds,stocks,movements,[doc]);
 assert.deepEqual(x.stock,{complete:true,days:6,opening:'35424.065',closing:'35263.535',receipts:'2312.47',consumption:'2473',continuity:'0',residual:'0'});
 assert.deepEqual(x.comparison,{days:6,totalDays:6,moved:'2346.97',received:'2312.47',nominalDelta:'34.5',discrepantDays:1});
 assert.deepEqual(x.daily.filter(d=>d.nominalDelta!=='0').map(d=>[d.date,d.nominalDelta,d.source.cells]),[['2026-08-03','34.5','D25:D28']]);
 assert.equal(x.daily[0].received,'0');
});

test('missing or conflicting lineage, duplicate stock and overlapping movement cannot introduce a gap or false zero',()=>{
 const absent=buildPlantStockTrace(ds,stocks.slice(1),movements,[doc]);
 assert.equal(absent.stock.residual,null);
 assert.equal(absent.daily[0].nominalDelta,null);
 assert.equal(absent.daily[0].status,'missing_stock');
 const rev=buildPlantStockTrace(ds,[...stocks,{...stocks[0],hash:'different'}],movements,[doc]);
 assert.equal(rev.daily[0].status,'duplicate_stock');
 assert.equal(rev.stock.receipts,null);
 const overlap=buildPlantStockTrace(ds,stocks,[...movements,{...movements[0],state:'manual_evidence',manualRows:1}],[doc]);
 assert.equal(overlap.daily[0].status,'transport_overlap');
 assert.equal(overlap.daily[0].transported,null);
 const missing=buildPlantStockTrace(ds,stocks,movements,[]);
 assert.equal(missing.comparison.nominalDelta,null);
 assert.equal(missing.daily[0].status,'unverified_stock');
});

test('carries documented stock continuity as a separate number, not operating consumption',()=>{
 const x=buildPlantStockTrace(ds.slice(0,2),[
   stock(ds[0],'100','10','5','105'),stock(ds[1],'110','10','5','115'),
 ],[],[doc]);
 assert.equal(x.stock.consumption,'10');
 assert.equal(x.stock.continuity,'5');
 assert.equal(x.stock.residual,'0');
 assert.equal(x.comparison.nominalDelta,null);
});

test('dates must be valid and cover at most 31 days',()=>{
 assert.equal(stockTraceDates('2026-08-01','2026-09-01'),null);
 assert.equal(stockTraceDates('2026-02-30','2026-03-01'),null);
 assert.equal(stockTraceDates('2026-08-07','2026-08-06'),null);
 assert.equal(stockTraceDates(undefined,null),null);
 assert.equal(stockTraceDates('2026-08-01','2026-08-31').length,31);
});

test('movement lookup stays tenant/date scoped, minimal and only uses positive verified historical gaps',()=>{
 const route=readFileSync('app/api/produccion/planta-stock-trace/route.ts','utf8');
 assert.match(route,/requireModuleAccess\(request, MODULE_KEYS\.PROD_OPERACIONES\)/);
 assert.match(route,/access\.organizationId !== org/);
 assert.match(route,/\.eq\('mine_scope','PLANTA'\)/);
 assert.match(route,/stock\.count !== stock\.data\.length/);
 assert.match(route,/day\.transportSource !== 'historical'/);
 assert.match(route,/\.eq\('organization_id',org\)\.eq\('movement_date',start\)\.eq\('validation_status','valid'\)/);
 assert.match(route,/\.eq\('normalized_metric_tons',day\.nominalDelta\)/);
 assert.doesNotMatch(route,/vehicle_plate|driver_name|source_payload|\.(insert|upsert|delete|update|rpc)\(/);
});
