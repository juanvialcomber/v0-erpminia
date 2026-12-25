import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {acceptanceAgendaCsv,acceptanceAreaFromQuery,acceptancePreparation,agendaOperationalSources,operationalSourceState,summarizeOperationalSourceCoverage,acceptanceReviewCapability,collectGanttAcceptanceCoverage} from '../lib/gerencia/gantt-acceptance-board.mjs';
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

const gates=['data','flow','access','qa'].map(key=>({key,state:'verified',evidence:'PRIVATE_GATE_EVIDENCE'}));
test('source availability does not change planned blockers or confirm acceptance',()=>{
  const choices=gates.map(gate=>({...gate,state:gate.key==='qa'?'blocked':gate.key==='data'?'pending':gate.state}));
  const result=acceptancePreparation(choices,'available');
  assert.equal(result.sourceLabel,'Indicadores disponibles');
  assert.equal(result.outstanding,2);
  assert.equal(result.nextLabel,'Prueba en producción');
  assert.equal(result.nextState,'blocked');
  assert.equal(acceptancePreparation([...gates,{key:'acceptance',state:'blocked'}],'missing').outstanding,0);
});
test('unseen, partial or duplicate gates do not imply that preparation is complete',()=>{
  for(const input of [undefined,gates.slice(0,3),[...gates,gates[0]],[...gates.slice(0,3),{key:'qa',state:'unknown'}]]){
    const result=acceptancePreparation(input,'restricted');
    assert.equal(result.outstanding,null);
    assert.equal(result.nextLabel,null);
    assert.equal(result.sourceLabel,'Acceso restringido');
  }
});
test('export includes planning and source states without documentary or person text',()=>{
  const area={...units[0],gates};
  const r=buildAcceptanceFollowup([area],[review],day);
  const csv=acceptanceAgendaCsv(r.rows,day,[{key:area.key,state:'partial',note:'PRIVATE_SOURCE_NOTE'}]);
  assert.match(csv,/Indicadores parciales/);
  assert.match(csv,/Requisitos técnicos comprobados según el plan/);
  assert.doesNotMatch(csv,/PRIVATE_GATE_EVIDENCE|PRIVATE_SOURCE_NOTE|PERSONAL_ID|PRIVATE_COMMENT|PRIVATE_EVIDENCE/);
});

test('agenda reuses already-scoped operational readings and labels separate evidence without implying records',()=>{
  const states=agendaOperationalSources({
    reviewAreas:[{key:'hse',state:'partial',note:'PRIVATE_HSE'}],
    minas:{stock:{state:'available',file:'PRIVATE_STOCK'},statistics:{state:'unavailable'},program:{state:'received'}},
    compras:{state:'available',count:0},planta:{state:'missing'},finanzas:null,
  });
  assert.deepEqual(states,[
    {key:'hse',state:'partial'},{key:'minas',state:'partial'},{key:'compras',state:'available'},
    {key:'planta',state:'missing'},{key:'finanzas',state:'restricted'},
  ]);
  const roster=Object.fromEntries(states.map(x=>[x.key,x.state]));
  assert.equal(operationalSourceState(states,'despacho'),'unknown');
  assert.equal(operationalSourceState(states,'laboratorio'),'unknown');
  assert.equal(acceptancePreparation(gates,roster.geologia).sourceLabel,'Fuente no integrada en esta agenda');
});
test('no response never becomes a permissions verdict and real conflicts survive the join',()=>{
  assert.equal(agendaOperationalSources(null),null);
  assert.equal(operationalSourceState(null,'minas'),'unavailable');
  const sources=agendaOperationalSources({minas:{stock:{state:'available'},statistics:{state:'conflict'},program:{state:'approved'}}});
  assert.equal(sources.find(x=>x.key==='minas').state,'conflict');
  assert.equal(sources.find(x=>x.key==='finanzas').state,'unavailable');
});


test('all 14 plan areas keep their own source state; gaps and duplicate sources fail closed',()=>{
  const roster=['mantenimiento','bodega','minas','compras','planta','finanzas','laboratorio','geologia','despacho','hse','rrhh','legal','ingenieria','gerencia'].map(key=>({key}));
  const sources=[{key:'minas',state:'available'},{key:'planta',state:'partial'},{key:'bodega',state:'restricted'},{key:'legal',state:'available'},{key:'legal',state:'available'},{key:'compras',state:'missing'},{key:'finanzas',state:'conflict'},{key:'gerencia',state:'invalid'}];
  const summary=summarizeOperationalSourceCoverage(roster,sources);
  assert.deepEqual(summary,{total:14,available:1,partial:1,unavailable:2,restricted:1,missing:1,conflict:1,unknown:7});
  assert.equal(summarizeOperationalSourceCoverage(roster,null),null);
  assert.equal(operationalSourceState(sources,'legal'),'unavailable');
  assert.equal(operationalSourceState(sources,'despacho'),'unknown');
});


test('area enablement and reviewer permission are separate and fail closed',()=>{
 assert.deepEqual(acceptanceReviewCapability(['minas'],['minas'],'minas'),{canReview:true,label:'Tu perfil puede registrar la revisión de esta área.'});
 assert.match(acceptanceReviewCapability(['minas'],['minas'],'bodega').label,/aún no está habilitado/);
 assert.match(acceptanceReviewCapability(['minas'],[],'minas').label,/solo consulta/);
 assert.equal(acceptanceReviewCapability(null,['minas'],'minas').canReview,false);
 const api=readFileSync('app/api/gerencia/gantt-acceptance/route.ts','utf8');
 assert.match(api,/acceptanceEnabledUnitKeys: REVIEWABLE_UNIT_KEYS/);
 assert.match(api,/reviewableUnitKeys: reviewer \? REVIEWABLE_UNIT_KEYS : \[\]/);
});
