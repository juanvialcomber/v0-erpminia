import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {monthEndScenario} from '../lib/production/month-end-scenario.mjs';
import {buildMinasPlantaPeriod,EXTRACTION_METRICS} from '../lib/production/minas-planta-period.mjs';

const today='2026-12-28';
function fixture({month='2026-12',days=20,unit='TMS',omit='',duplicate=false,zero=false,source=true}={}){
 const start=month+'-01',through=month+'-'+String(days).padStart(2,'0');
 const shifts=Array.from({length:days},(_,i)=>['A','B'].map(code=>{
   const day=month+'-'+String(i+1).padStart(2,'0');
   return {plant_shift_id:day+code,operation_date:day,shift_code:code,mineral_dry_metric_tons:zero?0:code==='A'?100:150,source_file:'fixture.xlsx'};
 })).flat().filter(r=>r.plant_shift_id!==omit);
 if(duplicate)shifts.push({...shifts[0],plant_shift_id:'duplicate'});
 const records=EXTRACTION_METRICS.map((record_type,i)=>({record_type,source_row:i,source_sheet:'fixture',normalized_values:{role:'actual',cutoff:through,unit:'t',value:zero?0:i===0?2000:1000,reported_unit:unit}}));
 return buildMinasPlantaPeriod({month,start,through,extractionDoc:source?{source_file:'fixture.xlsx',period_start:start,period_end:through}:null,extractionState:source?'available':'missing',records,plantRows:shifts,plantAvailable:true,generatedAt:today});
}
test('calendar scenario uses exactly the verified cumulative cut and labels its age',()=>{
 const r=monthEndScenario(fixture(),today);
 assert.equal(r.through,'2026-12-20');assert.equal(r.asOf,today);assert.equal(r.end,'2026-12-31');
 assert.deepEqual([r.elapsedDays,r.totalDays,r.remainingDays,r.daysAfterCut],[20,31,11,8]);
 assert.deepEqual(r.rows.map(x=>[x.label,x.rate,x.estimate,x.status]),[
 ['Extracción total',150,4650,'scenario'],['Peumo',100,3100,'scenario'],['Don Jaime',50,1550,'scenario'],['Planta · tratamiento',250,7750,'scenario']]);
});
test('incomplete or duplicate paired shifts do not project the available subtotal',()=>{
 for(const g of [{omit:'2026-12-10A'},{duplicate:true}]){
   const r=monthEndScenario(fixture(g),today);assert.equal(r.rows[3].estimate,null);assert.equal(r.rows[3].status,'missing');
   assert.equal(r.rows[0].estimate,4650);
 }
});
test('unknown mass basis never projects, known wet remains wet, missing source stays missing',()=>{
 const unknown=monthEndScenario(fixture({unit:'t'}),today);
 assert.deepEqual(unknown.rows.slice(0,3).map(x=>x.status),['unknown_basis','unknown_basis','unknown_basis']);
 assert.ok(unknown.rows.slice(0,3).every(x=>x.estimate===null));
 const wet=monthEndScenario(fixture({unit:'TMH'}),today);
 assert.deepEqual(wet.rows.map(x=>x.unit),['TMH','TMH','TMH','TMS']);
 assert.equal(wet.rows[3].estimate,7750);
 assert.ok(monthEndScenario(fixture({source:false}),today).rows.slice(0,3).every(x=>x.estimate===null));
});
test('minimum week, explicit zero and genuine closed month remain distinct',()=>{
 const short=monthEndScenario(fixture({days:6}),today);assert.ok(short.rows.every(x=>x.status==='short_sample'&&x.estimate===null));
 const zero=monthEndScenario(fixture({days:7,zero:true}),today);assert.ok(zero.rows.every(x=>x.status==='scenario'&&x.estimate===0));
 const closed=monthEndScenario(fixture({days:31}),'2027-01-01');
 assert.equal(closed.state,'closed');assert.equal(closed.rows[3].status,'closed');assert.equal(closed.rows[3].estimate,7750);
 const incomplete=monthEndScenario(fixture({days:31,omit:'2026-12-31A'}),'2027-01-01');
 assert.equal(incomplete.rows[3].estimate,null);
});
test('no retrospective projection after month end and no invalid future/cross-month cut',()=>{
 const r=monthEndScenario(fixture(),'2027-01-01');
 assert.equal(r.state,'past_cut');assert.ok(r.rows.every(x=>x.estimate===null&&x.status==='past_cut'));
 assert.equal(monthEndScenario(fixture(),'2026-12-19'),null);
 assert.equal(monthEndScenario({...fixture(),start:'2026-12-02'},today),null);
 const leap=monthEndScenario(fixture({month:'2024-02',days:10}),'2024-02-11');
 assert.equal(leap.totalDays,29);assert.equal(leap.rows[3].estimate,7250);
});
test('only same authorized API and existing board expose the scenario; no target or new query',()=>{
 const route=readFileSync('app/api/produccion/minas-planta/route.ts','utf8');
 const board=readFileSync('components/dashboard/minas-planta-board.tsx','utf8');
 assert.match(route,/monthEndScenario\(snapshot,today\)/);
 assert.match(board,/report\.monthEnd&&<MonthEndScenarioView model=\{report\.monthEnd\}/);
 assert.doesNotMatch(readFileSync('components/dashboard/month-end-scenario.tsx','utf8'),/fetch\(|text-red|destructive|<table/);
});

process.env.NODE_ENV='test';
const require=createRequire(import.meta.url);
const {JSDOM}=require('jsdom');
const dom=new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window=dom.window;globalThis.document=dom.window.document;
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
globalThis.HTMLElement=dom.window.HTMLElement;
const React=require('react');
const {render,screen,within,cleanup}=require('@testing-library/react');
const ts=require('typescript');
const exports={};
const compiled=ts.transpileModule(readFileSync('components/dashboard/month-end-scenario.tsx','utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
runInNewContext(compiled,{exports,require:name=>{assert.equal(name,'react/jsx-runtime');return require(name);}});
const View=exports.MonthEndScenarioView;
test('UI displays four independent rows, dated scenario and explicit elapsed lag',()=>{
 render(React.createElement(View,{model:monthEndScenario(fixture(),today)}));
 const section=screen.getByRole('region',{name:'Escenario de cierre mensual'});
 const list=within(section).getByRole('list',{name:'Ritmo y cierre por área'});
 assert.equal(within(list).getAllByRole('listitem').length,4);
 assert.match(section.textContent,/20\/31 días calendario/);
 assert.match(section.textContent,/8 días desde el corte/);
 assert.match(section.textContent,/No es una meta ni un pronóstico aprobado/);
 assert.match(section.textContent,/7\.750 TMS/);
 cleanup();
});
test('missing plant data does not display a false estimate; historical cut explains no extrapolation',()=>{
 render(React.createElement(View,{model:monthEndScenario(fixture({omit:'2026-12-10A'}),today)}));
 const list=screen.getByRole('list',{name:'Ritmo y cierre por área'});
 const row=within(list).getAllByRole('listitem')[3];
 assert.match(row.textContent,/Corte no verificable/);assert.doesNotMatch(row.textContent,/7\.750|0 TMS/);
 cleanup();
 render(React.createElement(View,{model:monthEndScenario(fixture(),'2027-01-01')}));
 assert.match(screen.getByRole('region',{name:'Escenario de cierre mensual'}).textContent,/No se extrapola retrospectivamente/);
 cleanup();
});
