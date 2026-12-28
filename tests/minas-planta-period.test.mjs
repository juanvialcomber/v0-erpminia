import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {buildMinasPlantaPeriod,EXTRACTION_METRICS,EXTRACTION_PLAN_METRICS,minasPlantaBounds,minasPlantaPinnedCut} from '../lib/production/minas-planta-period.mjs';

const start='2026-12-01',through='2026-12-02',month='2026-12';
const sheet='Fixture extracción';
const metric=(index,value,reported_unit='TMS')=>({record_type:EXTRACTION_METRICS[index],source_sheet:sheet,source_row:10+index,
  normalized_values:{role:'actual',value,unit:'t',cutoff:through,reported_unit}});
const shift=(date,code,dry,id=date+code)=>({plant_shift_id:id,operation_date:date,shift_code:code,mineral_dry_metric_tons:dry,source_file:null});
const rows=[shift(start,'A',0),shift(start,'B','120.4'),shift(through,'A',100),shift(through,'B',90)];
const records=[metric(0,100),metric(1,200)];
const report=(overrides={})=>buildMinasPlantaPeriod({month,start,through,extractionState:'available',
  extractionDoc:{source_file:'fixture.xlsx',period_start:start,period_end:through},records,plantRows:rows,plantAvailable:true,generatedAt:through,...overrides});

test('bounds include the last day of leap-year February and never future days',()=>{
  assert.deepEqual(minasPlantaBounds('2024-02','2024-03-01'),{start:'2024-02-01',end:'2024-02-29'});
  assert.deepEqual(minasPlantaBounds(month,through),{start,end:through});
  assert.equal(minasPlantaBounds('2026-13',through),null);
  assert.equal(minasPlantaBounds('2027-01',through),null);
});

test('only matched dry sources give the signed difference; reported zero is a valid shift',()=>{
  const r=report();
  assert.deepEqual(r.extraction.mines.map(x=>[x.mine,x.value]),[['Peumo',100],['Don Jaime',200]]);
  assert.equal(r.extraction.value,300);
  assert.equal(r.plant.value,310.4);
  assert.equal(r.difference,10.4);
  assert.equal(report({records:[metric(0,200),metric(1,200)]}).difference,-89.6);
});

test('legacy tonnes are reported without comparison, and unlike units are never added',()=>{
  const legacy=report({records:[metric(0,100,'t'),metric(1,200,'t')]});
  assert.equal(legacy.extraction.value,300);
  assert.equal(legacy.extraction.unit,'t');
  assert.equal(legacy.difference,null);
  assert.equal(legacy.reason,'unit_unverified');
  assert.equal(report({records:[metric(0,100),metric(1,200,'t')]}).extraction.value,null);
});

test('missing, ambiguous, or incompatible extraction evidence never shows a delta',()=>{
  for(const overrides of [
    {extractionState:'conflict'}, {records:[...records,metric(0,10)]},
    {extractionDoc:{period_start:start,period_end:'2026-12-03'}},
    {records:[metric(0,-1),metric(1,100)]},
    {records:[metric(0,'', 'TMS'),metric(1,0)]}
  ]){
    const r=report(overrides);
    assert.equal(r.extraction.value,null);
    assert.equal(r.difference,null);
  }
});

test('missing or duplicate shifts are gaps, not zero; inaccessible or duplicate identifiers are unverifiable',()=>{
  const partial=report({plantRows:rows.slice(0,3)});
  assert.equal(partial.difference,null);
  assert.deepEqual(partial.plant.gaps,[through]);
  assert.equal(partial.plant.observedSubtotal,120.4);
  assert.equal(report({plantRows:[...rows,shift(through,'B',3,'new')]}).plant.coveredDays,1);
  assert.equal(report({plantRows:[...rows.slice(0,3),shift(through,'B',90,rows[0].plant_shift_id)]}).plant.state,'unavailable');
  assert.equal(report({plantAvailable:false}).plant.observedSubtotal,null);
  assert.equal(report({plantRows:[shift(start,'A',0)]}).plant.value,null);
});

test('explicitly tagged trial shifts do not inflate treatment',()=>{
  const r=report({plantRows:[...rows,{...shift(through,'B',123,'UAT'),source_file:'UAT test fixture.xlsx'}]});
  assert.equal(r.plant.excludedTrials,1);
  assert.equal(r.plant.value,310.4);
});

test('read-only route scopes all three sources to the authorized organization and never uses Gantt',()=>{
  const route=readFileSync(new URL('../app/api/produccion/minas-planta/route.ts',import.meta.url),'utf8');
  assert.match(route,/requireModuleAccess\(request,MODULE_KEYS\.PROD_OPERACIONES\)/);
  assert.match(route,/access\.user\.id!==context\.userId/);
  assert.equal((route.match(/\.eq\('organization_id',org\)/g)||[]).length,3);
  assert.match(route,/\.eq\('canonical_role','canonical'\)/);
  assert.doesNotMatch(route,/\bGantt\b|\.(insert|update|upsert|delete|rpc)\(/i);
});


test('Plant coverage identifies each actionable gap without converting missing tonnes to zero',()=>{
  const r=report({plantRows:[shift(start,'A',0),shift(start,'C',20),shift(through,'A',null),shift(through,'B',90),shift(through,'B',92,'extra')]});
  assert.deepEqual(r.plant.gapDetails,[
    {day:start,a:'verified',b:'missing',unexpected:1},
    {day:through,a:'invalid_dry_tons',b:'duplicate',unexpected:0}
  ]);
  assert.equal(r.plant.value,null);
  assert.equal(r.difference,null);
});
test('unverified source does not turn an inaccessible or ambiguous feed into specific missing shifts',()=>{
  assert.deepEqual(report({plantAvailable:false,plantRows:[]}).plant.gapDetails,[]);
  assert.deepEqual(report({plantRows:[...rows.slice(0,3),shift(through,'B',90,rows[0].plant_shift_id)]}).plant.gapDetails,[]);
  assert.deepEqual(report().plant.gapDetails,[]);
});

test('TMS delta compares unrounded totals and rounds exact decimal halves away from zero',()=>{
  const exactly=(extracted,a,b=0)=>report({
    records:[metric(0,extracted),metric(1,0)],
    plantRows:[shift(start,'A',a),shift(start,'B',b),shift(through,'A',0),shift(through,'B',0)],
  });
  assert.equal(exactly(.9996,1.0004).difference,.001);
  assert.equal(exactly(1.0004,.9996).difference,-.001);
  assert.equal(exactly(1,1.0005).difference,.001);
  assert.equal(exactly('1.0005','1').difference,-.001);
  assert.equal(exactly('1.0005','1.0005').difference,0);
  assert.equal(exactly('1','1.000499999999999999').difference,0);
  assert.equal(exactly('1','1.000500000000000001').difference,.001);
  assert.equal(exactly('999999999.1234567','999999998.1239567','1').difference,.001);
  assert.equal(exactly(0,5e-7).difference,0);
});

const plan=(index,value,reported_unit,cutoff=through)=>({record_type:EXTRACTION_PLAN_METRICS[index],source_sheet:sheet,source_row:10+index%2,normalized_values:{role:index<2?'plan':'month_plan',unit:'t',value,cutoff,...(reported_unit?{reported_unit}:{})}});
test('reference at cutoff and full month stay separate; no ratio with missing basis',()=>{
 const r=report({records:[...records,plan(0,140),plan(1,250),plan(2,600),plan(3,800)]});
 assert.deepEqual(r.extraction.expected,{amount:390,unit:null});assert.deepEqual(r.extraction.target,{amount:1400,unit:null});
 assert.deepEqual(r.extraction.mines.map(x=>x.compliance),[null,null]);
 assert.equal(r.extraction.value,300);assert.equal(r.difference,10.4);
});
test('only explicitly matched reported mass basis and exact cut can produce comparison',()=>{
 const ok=report({records:[...records,plan(0,125,'TMS'),plan(1,250,'TMS')]});
 assert.deepEqual(ok.extraction.mines.map(x=>x.compliance),[80,80]);
 const invalid=report({records:[...records,plan(0,125,'TMH'),plan(1,250,'TMS','2026-12-03')]});
 assert.deepEqual(invalid.extraction.mines.map(x=>x.compliance),[null,null]);assert.equal(invalid.extraction.expected,null);
 assert.equal(report({records:[...records,plan(0,125,'TMS'),plan(0,126,'TMS'),plan(1,250,'TMS')]}).extraction.expected,null);
});
test('verified empty treatment source is not zero production; UI leads to dated coverage',()=>{
 const empty=report({plantRows:[]});assert.equal(empty.plant.sourceRows,0);assert.equal(empty.plant.value,null);assert.equal(empty.difference,null);
 assert.equal(report({plantAvailable:false}).plant.sourceRows,null);
 const ui=readFileSync(new URL('../components/dashboard/minas-planta-board.tsx',import.meta.url),'utf8');
 assert.match(ui,/base sin confirmar/);assert.match(ui,/cobertura=1#brechas-turnos/);assert.match(ui,/id="brechas-turnos"/);assert.match(ui,/Sin registros de tratamiento seco/);
 const page=readFileSync(new URL('../app/dashboard/produccion/minas-planta/page.tsx',import.meta.url),'utf8');assert.match(page,/minasPlantaBounds\(mes,currentChileDate\(\)\)/);
});

test('coverage link pins the displayed cut; later same-month workbook is not substituted',()=>{
 const today='2026-12-28';const old='2026-12-20',newer='2026-12-25';
 assert.equal(minasPlantaPinnedCut('2026-12',today,old),old);assert.equal(minasPlantaPinnedCut('2026-12',today,newer),newer);
 for(const invalid of ['2026-12-29','2026-11-30','2026-12-32',['2026-12-20']])assert.equal(minasPlantaPinnedCut('2026-12',today,invalid),null);
 const pinned=report({through:old,extractionDoc:{source_file:'newer.xlsx',period_start:start,period_end:newer},records:[],plantRows:[]});
 assert.equal(pinned.through,old);assert.equal(pinned.extraction.value,null);assert.equal(pinned.plant.expectedDays,20);
 const route=readFileSync(new URL('../app/api/produccion/minas-planta/route.ts',import.meta.url),'utf8');
 assert.match(route,/if\(pinned\)docQuery=docQuery.eq\('period_end',pinned\)/);assert.match(route,/const through=pinned\?\?latest\?\.period_end\?\?window.end/);
 const ui=readFileSync(new URL('../components/dashboard/minas-planta-board.tsx',import.meta.url),'utf8');
 assert.match(ui,/corte='\+encodeURIComponent\(report.through\)/);assert.match(ui,/data.through===selectedCut/);
});

const assayed=(day,code,tms,grade,recovery,extra={})=>{
 const feed=tms*grade/100;
 return {...shift(day,code,tms),head_grade_pct:grade,recovery_pct:recovery,contained_feed_cu_metric_tons:feed,recovered_fine_cu_metric_tons:feed*recovery/100,fine_state:'deterministic',...extra};
};
test('metal recovery uses contained copper, not the arithmetic mean of shift percentages',()=>{
 const r=report({plantRows:[assayed(start,'A',100,1,50),assayed(start,'B',200,2,75),assayed(through,'A',100,3,100),assayed(through,'B',200,1,50)]});
 assert.deepEqual(r.metallurgy,{coveredShifts:4,expectedShifts:4,headGradePct:1.667,recoveryPct:75,recoveredFineTons:7.5});
});
test('incomplete assay coverage leaves period metal KPIs null without hiding verified treatment',()=>{
 const a=[assayed(start,'A',100,1,50),assayed(start,'B',200,2,75),assayed(through,'A',100,3,100),shift(through,'B',200)];
 const r=report({plantRows:a});assert.equal(r.plant.value,600);
 assert.deepEqual(r.metallurgy,{coveredShifts:3,expectedShifts:4,headGradePct:null,recoveryPct:null,recoveredFineTons:null});
 assert.equal(report({plantRows:a.slice(0,3)}).metallurgy.recoveredFineTons,null);
});
test('out-of-range or inconsistent fine metrics fail closed; no false totals from duplicate shifts',()=>{
 const a=[assayed(start,'A',100,1,50),assayed(start,'B',200,2,75),assayed(through,'A',100,3,100),assayed(through,'B',200,1,50)];
 for(const bad of [{recovery_pct:101},{head_grade_pct:-1},{contained_feed_cu_metric_tons:100},{recovered_fine_cu_metric_tons:0.001},{fine_state:'no_assay'}]){
  const r=report({plantRows:[...a.slice(0,3),{...a[3],...bad}]});assert.equal(r.metallurgy.coveredShifts,3);assert.equal(r.metallurgy.recoveredFineTons,null);
 }
 const duplicate=report({plantRows:[...a,a[3]]});assert.equal(duplicate.metallurgy.coveredShifts,null);assert.equal(duplicate.metallurgy.headGradePct,null);
});
test('zero production with explicit assay zero is not a divide-by-zero KPI',()=>{
 const a=[assayed(start,'A',0,0,0),assayed(start,'B',0,0,0),assayed(through,'A',0,0,0),assayed(through,'B',0,0,0)];
 const r=report({plantRows:a});assert.deepEqual(r.metallurgy,{coveredShifts:4,expectedShifts:4,headGradePct:null,recoveryPct:null,recoveredFineTons:0});
});
test('metal indicators are obtained from the exact same authorized fine-copper rows',()=>{
 const route=readFileSync(new URL('../app/api/produccion/minas-planta/route.ts',import.meta.url),'utf8');
 assert.match(route,/head_grade_pct,recovery_pct,contained_feed_cu_metric_tons,recovered_fine_cu_metric_tons,fine_state/);
 const ui=readFileSync(new URL('../components/dashboard/minas-planta-board.tsx',import.meta.url),'utf8');
 assert.match(ui,/Indicadores metalúrgicos del mismo corte/);assert.match(ui,/fino calculado, no despacho/);
});

test('control of extraction returns signed gaps by mine and total only on compatible bases',()=>{
 const r=report({records:[...records,plan(0,125,'TMS'),plan(1,150,'toneladas secas')]});
 assert.deepEqual(r.extraction.mines.map(row=>row.comparison),[
  {status:'comparable',gap:-25,compliance:80},
  {status:'comparable',gap:50,compliance:133.333},
 ]);
 assert.deepEqual(r.extraction.comparison,{status:'comparable',gap:25,compliance:109.091});
 assert.deepEqual(r.extraction.expected,{amount:275,unit:'TMS'});
 const zero=report({records:[...records,plan(0,0,'TMS'),plan(1,150,'TMS')]});
 assert.deepEqual(zero.extraction.mines[0].comparison,{status:'zero_reference',gap:100,compliance:null});
});
test('missing, conflicting and noncomparable quantities never become an operational deviation',()=>{
 const r=report({records:[...records,plan(0,125),plan(1,150,'TMH')]});
 assert.deepEqual(r.extraction.mines.map(row=>row.comparison),[
   {status:'unknown_basis',gap:null,compliance:null},
   {status:'different_basis',gap:null,compliance:null},
 ]);
 assert.equal(r.extraction.comparison.gap,null);
 assert.equal(r.extraction.comparison.status,'mixed_reference_basis');
 assert.equal(report({records:[...records,plan(0,125,'TMS'),plan(0,125,'TMS')]}).extraction.mines[0].comparison.status,'missing_reference');
 assert.equal(report({records:[metric(0,100,'TMH'),metric(1,200,'t')]}).extraction.value,null);
 assert.equal(report({records:[metric(0,100,'TMH'),metric(1,200,'t')]}).extraction.comparison.status,'mixed_actual_basis');
 const wet=report({records:[metric(0,100,'TMH'),metric(1,200,'TMH'),plan(0,125,'TMH'),plan(1,250,'TMH')]});
 assert.equal(wet.extraction.unit,'TMH');assert.equal(wet.extraction.comparison.compliance,80);assert.equal(wet.difference,null);
});
test('daily treatment series contains only complete paired shifts and preserves genuine zero',()=>{
 const r=report({plantRows:[shift(start,'A',0),shift(start,'B',0),shift(through,'A',100)]});
 assert.deepEqual(r.plant.daily,[{day:start,treated:0},{day:through,treated:null}]);
 assert.equal(r.plant.value,null);
 assert.deepEqual(report({plantAvailable:false}).plant.daily,[]);
 assert.deepEqual(report({plantRows:[...rows,shift(through,'B',6,rows[0].plant_shift_id)]}).plant.daily,[]);
});
test('a mining program received as draft never becomes a plant treatment target',()=>{
 const program={state:'received',code:'MINE-2026-12',start,end:'2026-12-31',source:'programa.pdf'};
 const r=report({program,records:[...records,plan(0,140),plan(1,250)]});
 assert.deepEqual(r.program,program);
 assert.equal(r.extraction.comparison.status,'unknown_basis');
 assert.equal(r.extraction.comparison.gap,null);
 assert.equal(r.plant.value,310.4);
 const ui=readFileSync(new URL('../components/dashboard/minas-planta-board.tsx',import.meta.url),'utf8');
 const route=readFileSync(new URL('../app/api/produccion/minas-planta/route.ts',import.meta.url),'utf8');
 assert.match(route,/readDocumentedProgram\(context,through\)/);assert.doesNotMatch(route,/program:\{[^}]*\.lines/);
 assert.match(ui,/no acredita una meta de tratamiento/);assert.match(ui,/Contrastar|Consultar programa y referencia vigente de Minas/);
 assert.match(ui,/Tratamiento diario al mismo corte/);assert.match(ui,/sólo días con ambos turnos/);
});
