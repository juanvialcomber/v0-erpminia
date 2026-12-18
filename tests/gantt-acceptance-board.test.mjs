import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {acceptanceAgendaCsv,acceptanceAreaFromQuery,collectGanttAcceptanceCoverage} from '../lib/gerencia/gantt-acceptance-board.mjs';
import {buildAcceptanceFollowup} from '../lib/gerencia/gantt-acceptance-followup.mjs';
const units=[
  {key:'bodega',name:'Bodega',endsOn:'2026-12-16'},
  {key:'legal',name:'Legal',endsOn:'2026-12-15'},
  {key:'minas',name:'Minas',endsOn:'2026-12-19'},
];
const review={unit_key:'bodega',decision:'accepted',reviewer_name:'PERSONAL_ID',comment:'PRIVATE_COMMENT',evidence_reference:'PRIVATE_EVIDENCE'};
const fulfilled=data=>({status:'fulfilled',value:{data,error:null}});
const day='2026-12-18';
test('a partial review read retains known decisions and never marks failed areas pending',()=>{
  const coverage=collectGanttAcceptanceCoverage(units,[fulfilled([review]),{status:'rejected',reason:new Error('time')},fulfilled([])]);
  assert.deepEqual(coverage,{reviews:[review],unavailableUnitKeys:['legal']});
  const result=buildAcceptanceFollowup(units,coverage.reviews,day,coverage.unavailableUnitKeys);
  assert.equal(result.counts.accepted,1);
  assert.equal(result.counts.pending,1);
  assert.equal(result.counts.unavailable,1);
  assert.equal(result.pastPlanEnd,0);
  assert.equal(result.rows.find(x=>x.unit.key==='legal').review,null);
});
test('mismatched, duplicated, missing or denied results are not borrowed from adjacent areas',()=>{
  const malformed=[
    fulfilled([{...review,unit_key:'legal'}]),
    fulfilled([{...review,unit_key:'legal'},{...review,unit_key:'legal'}]),
    {status:'fulfilled',value:{data:[],error:{message:'denied'}}},
  ];
  assert.deepEqual(collectGanttAcceptanceCoverage(units,malformed),{reviews:[],unavailableUnitKeys:['bodega','legal','minas']});
  assert.equal(buildAcceptanceFollowup(units,[],day,units.map(u=>u.key)).pastPlanEnd,null);
});
test('the committee agenda remains a 14-area compatible snapshot without personal or documentary contents',()=>{
  const result=buildAcceptanceFollowup([units[0],{...units[1],name:' =SUM(1+1) '},units[2]],[review],day,['minas']);
  const csv=acceptanceAgendaCsv(result.rows,result.day);
  assert.match(csv,/^\uFEFF/);
  assert.match(csv,/Aceptación registrada con referencia/);
  assert.match(csv,/No verificable/);
  assert.match(csv,/Sí, no validada por este reporte/);
  assert.match(csv,/"' =SUM\(1\+1\) "/);
  assert.equal(csv.split('\r\n').length,4);
  assert.doesNotMatch(csv,/PERSONAL_ID|PRIVATE_COMMENT|PRIVATE_EVIDENCE/);
  assert.equal(acceptanceAgendaCsv(result.rows,null),null);
  assert.equal(acceptanceAgendaCsv(buildAcceptanceFollowup(units,null,day).rows,day),null);
});
test('valid area keys are shareable without allowing duplicated or irrelevant selection',()=>{
  assert.equal(acceptanceAreaFromQuery(units,['bodega']),'bodega');
  for (const raw of [['minas','bodega'],['/elsewhere'],[],null,'bodega']) assert.equal(acceptanceAreaFromQuery(units,raw),null);
});
test('the acceptance API extends read coverage without widening posting roles',()=>{
  const api=readFileSync('app/api/gerencia/gantt-acceptance/route.ts','utf8');
  assert.match(api,/Promise\.allSettled\(ganttUnits.map/);
  assert.match(api,/latestUnitCoverage\.unavailableUnitKeys.length\?null:latestUnitCoverage.reviews/);
  assert.match(api,/\.eq\('organization_id',context.organizationId\)\.eq\('unit_key',unit.key\)/);
  assert.match(api,/REVIEWABLE_UNIT_KEYS = \['minas'\]/);
  assert.match(api,/Se requiere el permiso específico de revisor Gantt/);
});
