import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildPlantFlowCoverage,matchingPlantPlan} from '../lib/production/plant-flow-coverage.mjs';

const start='2026-08-01', end='2026-08-18', cutoff='2026-08-06';
const shift=(date,n=100,extra={})=>({operation_date:date,plant_shift_id:date+'-A',plant_validation_status:'valid',treated_metric_tons:n,...extra});
const flow=(date,n=100,extra={})=>({operation_date:date,movement_source_cutoff:cutoff,movement_source_state:'within_source_window',transported_t:n,movement_rows:1,manual_movement_rows:0,...extra});
const build=(p,f)=>buildPlantFlowCoverage(p,f,start,end);

test('only the exact overlap feeds both totals and their difference',()=>{
 const dates=Array.from({length:18},(_,i)=>'2026-08-'+String(i+1).padStart(2,'0'));
 const result=build(dates.map(d=>shift(d)),dates.map((d,i)=>i<6?flow(d,80):flow(d,null,{movement_source_state:'outside_source_window'})));
 assert.equal(result.plantDays,18);assert.equal(result.matchedDays,6);assert.equal(result.state,'partial_source_window');
 assert.equal(result.transported,480);assert.equal(result.treated,600);assert.equal(result.delta,-120);
 assert.equal(result.daily.at(-1).delta,null);
});

test('missing evidence remains null; an explicit historical zero within cutoff is comparable',()=>{
 const no=build([shift('2026-08-08')],[flow('2026-08-08',0,{movement_source_cutoff:null})]);
 assert.deepEqual([no.state,no.matchedDays,no.transported,no.treated,no.delta],['no_overlap',0,null,null,null]);
 const yes=build([shift('2026-08-05',20)],[flow('2026-08-05',0,{movement_rows:0})]);
 assert.deepEqual([yes.transported,yes.treated,yes.delta,yes.movements],[0,20,-20,0]);
});

test('do not silently sum invalid turns, duplicate flows or overlapping manual/historical transport',()=>{
 const day='2026-08-05';
 assert.equal(build([shift(day,null)],[flow(day)]).daily[0].status,'plant_unverified');
 assert.equal(build([shift(day,10,{plant_validation_status:'review'})],[flow(day)]).daily[0].status,'plant_unverified');
 assert.equal(build([shift(day),shift(day)],[flow(day)]).daily[0].status,'plant_unverified');
 assert.equal(build([shift(day)],[flow(day),flow(day)]).daily[0].status,'overlapping_transport');
 assert.equal(build([shift(day)],[flow(day,100,{movement_source_state:'historical_and_manual_evidence',manual_movement_rows:1})]).daily[0].status,'overlapping_transport');
});

test('manual evidence covers its date only and does not change the historical cutoff',()=>{
 const result=build([shift('2026-08-09'),shift('2026-08-10')],[
   flow('2026-08-09',100,{movement_source_state:'manual_evidence',manual_movement_rows:1}),
   flow('2026-08-10',100,{movement_source_state:'manual_evidence',manual_movement_rows:0}),
 ]);
 assert.equal(result.matchedDays,1);assert.equal(result.manualDays,1);assert.equal(result.cutoff,cutoff);
 assert.equal(result.daily[1].status,'transport_missing');
});

test('two daily differences cannot cancel into a claim of reconciled stock',()=>{
 const output=build([shift('2026-08-05'),shift('2026-08-06')],[flow('2026-08-05',90),flow('2026-08-06',110),flow('2026-08-04',42)]);
 assert.equal(output.delta,0);assert.equal(output.daysWithDifference,2);assert.equal(output.transportOnlyDays,1);
});

test('progress is not computed against a plan from a different month, draft or partial period',()=>{
 const p={status:'active',period_start:start,period_end:'2026-08-31'};
 assert.equal(matchingPlantPlan(p,start,end),true);
 assert.equal(matchingPlantPlan({...p,period_start:'2026-07-01'},start,end),false);
 assert.equal(matchingPlantPlan({...p,status:'draft'},start,end),false);
 assert.equal(matchingPlantPlan({...p,period_end:'2026-08-18'},start,end),false);
 assert.equal(matchingPlantPlan({status:'active',period_start:'2028-02-01',period_end:'2028-02-29'},'2028-02-01','2028-02-19'),true);
});

test('API keeps a read-only, bounded comparison and prevents false month progress',()=>{
 const route=readFileSync('app/api/produccion/planta-metalurgia/route.ts','utf8');
 assert.match(route,/rowsResult\.count !== rows\.length \|\| flowResult\.count !== flowResult\.data\?\.length/);
 assert.match(route,/planMatchesPeriod && deterministicShifts > 0/);
 assert.doesNotMatch(route,/\.(insert|upsert|delete|update)\(/);
});
