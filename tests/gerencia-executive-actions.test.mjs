import test from 'node:test';
import assert from 'node:assert/strict';
import {executiveActions,equipmentReportAnchor,executiveActionGroups,executiveSourceGaps,executiveTripPlanSummary,executiveActionMatches,executiveInitialActions,executiveFollowUp} from '../lib/gerencia/executive-actions.mjs';
import {equipmentReports} from '../lib/gerencia/executive-source-signals.mjs';
const base={environment:{status:'not_enabled'},metallurgy:{status:'not_enabled'},budget:{status:'not_enabled'}};
test('all priority actions carry a permitted direct destination and actual safety reports come first',()=>{
 const f={...base,environment:{status:'available',items:[{key:'p1',label:'Piscina 1',state:'clean_low',stale:false},{key:'p2',label:'Piscina 2',state:'unknown',stale:false}]},metallurgy:{status:'available',grade:{date:'2026-09-10',shifts:[{shift:'A',balanceIncomplete:true}],ambiguous:false,stale:false}},operations:{status:'available',dispatch:{qualityRequest:{reference:'lunes 7'}},equipment:[{mine:'Don Jaime',status:'reported',date:'2026-09-08',out:1,risks:[]},{mine:'San Pedro',status:'reported',date:'2026-09-08',out:0,risks:['Fuga reportada']},{mine:'Peumo',status:'reported',date:'2026-09-08',out:0,risks:[]}]}};
 const actions=executiveActions(f);
 assert.equal(actions[0].title,'Confirmar estado de equipos · San Pedro');assert.equal(actions.length,5);
 assert.equal(actions.find(x=>x.id==='dispatch-quality').href,'/dashboard/produccion/despachos#novedades-despacho');
 assert.equal(actions.find(x=>x.id==='environment-missing').href,'/dashboard/produccion/planta-metalurgia#novedades-planta');
 assert.equal(actions.find(x=>x.id==='grade').href,'/dashboard/produccion/quimica');
 assert.ok(actions.every(x=>x.cta&&x.href));assert.ok(actions.filter(x=>x.report).every(x=>x.href==='#'+x.report));
 assert.equal(equipmentReportAnchor('No verificado'),null);assert.equal(executiveActions(base).length,0);
});
test('row detail retains source positions and sanitized risks, never raw asset names or issues',()=>{
 const m={id:'a',source_sha256:'a'.repeat(64),source_cutoff_date:'2026-09-10',email_sent_at:'2026-09-10T14:00:00Z',download_state:'downloaded',ingest_state:'staged',source_profile:{meter_rows:1}};
 const data=equipmentReports([m],[{source_manifest_id:'a',source_file_sha256:m.source_sha256,mine_name:'San Pedro',report_date:m.source_cutoff_date,asset_name_raw:'private-id',reported_equipment_status:'OPERATIVO',reported_issue:'private note: fuga en estanque de combustible',source_row:12,source_sheet:'Reporte Diario',evidence_status:'email_workbook_no_meter_photo'}],'2026-09-11').find(x=>x.mine==='San Pedro');
 assert.deepEqual(data.attentionRows,[{row:12,sheet:'Reporte Diario',state:'Observación de seguridad',risks:['Fuga de combustible reportada']}]);assert.doesNotMatch(JSON.stringify(data),/private/);
});

test('alert CTA paths resolve to real anchored sections and agenda counters filter in place',async()=>{
 const {readFile}=await import('node:fs/promises');
 const [view,agenda,plant,dispatch]=await Promise.all([
  'components/dashboard/executive-focus.tsx','components/dashboard/general-management-home.tsx',
  'components/production/plant-metallurgy-dashboard.tsx','app/dashboard/produccion/despachos/page.tsx'
 ].map(path=>readFile(path,'utf8')));
 assert.match(view,/visibleActions\.map\(action=>/);
 assert.match(view,/onClick=\{\(\)=>openReport\(action\.report!\)\}/);
 assert.match(view,/href=\{action\.href\}/);
 assert.match(view,/element\.open=true/);
 assert.match(plant,/id="novedades-planta"/);
 assert.match(plant,/newsRef\.current\.open=true/);
 assert.match(dispatch,/id="novedades-despacho"/);
 assert.match(agenda,/onClick=\{\(\)=>selectAgenda\('overdue'\)\}/);
 assert.match(agenda,/onClick=\{\(\)=>selectAgenda\('critical'\)\}/);
});

test('area focus reconciles all actions without asserting individual responsibility',()=>{
 const actions=executiveActions({...base,operations:{status:'available',dispatch:{qualityRequest:{}},equipment:[{mine:'San Pedro',status:'reported',date:'2026-12-28',out:0,risks:['Fuga']},{mine:'Peumo',status:'ambiguous',date:'2026-12-28'}]}});
 const groups=executiveActionGroups(actions);
 assert.equal(groups.reduce((sum,g)=>sum+g.total,0),actions.length);
 assert.equal(groups.reduce((sum,g)=>sum+g.urgent,0),actions.filter(a=>a.tone==='urgent').length);
 assert.equal(actions[0].impact,'Seguridad');assert.equal(actions[0].area,'Minas / Mantenimiento');
 assert.equal(actions.find(a=>a.id==='dispatch-quality').impact,'Continuidad de despacho');
 assert.equal(actions.find(a=>a.tone==='review').impact,'Calidad del dato');
 assert.ok(!JSON.stringify(actions).includes('assignee'));
 assert.deepEqual(executiveActionGroups([]),[]);
});

test('one chemistry decision contains both incomplete canonical balance and subsequent cited receipt',()=>{
 const f={...base,metallurgy:{status:'available',grade:{date:'2026-12-26',stale:false,ambiguous:false,shifts:[{shift:'A',balanceIncomplete:true}]},reportedGrades:{latest:{date:'2026-12-27'}}}};
 const actions=executiveActions(f);assert.equal(actions.length,1);assert.match(actions[0].detail,/2026-12-26/);assert.match(actions[0].detail,/2026-12-27/);assert.equal(actions[0].href,'/dashboard/produccion/quimica');
});
test('source coverage distinguishes missing, partial, denied and verified empty inputs',()=>{
 assert.deepEqual(executiveSourceGaps(base),[]);
 assert.deepEqual(executiveSourceGaps({...base,operations:{status:'available',minePlans:[],dispatch:null,equipment:null},environment:{status:'available',truncated:true,items:[]},metallurgy:{status:'available',grade:null,reportSource:'unavailable'},budget:{status:'unavailable'}}),['Coordinación de Despachos','Reportes de equipos','Instalaciones ambientales (consulta parcial)','Leyes canónicas','Respaldo de Química','Presupuesto 2027']);
 assert.deepEqual(executiveSourceGaps({...base,operations:{status:'available',minePlans:[],dispatch:{},equipment:[]}}),[]);
});
test('compact focus keeps source gaps and critical filters actionable without opening the evidence by default',async()=>{
 const {readFile}=await import('node:fs/promises');const ui=await readFile('components/dashboard/executive-focus.tsx','utf8');
 assert.match(ui,/setPriorityFilter\(priority\);setAreaFilter\(null\)/);assert.match(ui,/setAreaFilter\(area\|\|null\);setPriorityFilter\('all'\)/);assert.match(ui,/Actualizar fuentes/);
 assert.match(ui,/aria-label="Cifras operacionales del corte"/); assert.match(ui,/no certifica inspección/);
 assert.match(ui,/<details className="rounded-md border p-3">/);assert.match(ui,/if\(outer\)outer.open=true;element.open=true/);
});

test('attributed and unattributed trip reports are never summed as distinct trips',()=>{
 assert.deepEqual(executiveTripPlanSummary([{mine:'Peumo',trips:8},{mine:null,trips:5}]),{named:[{mine:'Peumo',trips:8}],unattributed:5});
 assert.deepEqual(executiveTripPlanSummary([{mine:null,trips:5}]),{named:[],unattributed:5});
 assert.deepEqual(executiveTripPlanSummary([]),{named:[],unattributed:0});
 assert.equal(executiveTripPlanSummary(null),null);assert.equal(executiveTripPlanSummary([{mine:'Peumo',trips:-1}]),null);
});

test('data-first equipment and dispatch summaries retain dates, uncertainty and actionable alerts',async()=>{
 const {readFile}=await import('node:fs/promises');const ui=await readFile('components/dashboard/executive-focus.tsx','utf8');
 assert.ok(ui.indexOf('Equipos reportados por faena')<ui.indexOf('aria-label="Acciones prioritarias"'));
 assert.match(ui,/r.out>0&&anchor\?<button[\s\S]+onClick=\{\(\)=>openReport\(anchor\)\}/);
 assert.match(ui,/Ver aviso de seguridad · /);assert.match(ui,/No se suman cortes de fechas diferentes/);
 assert.match(ui,/r.status==='missing'\?'Sin reporte reciente'/);
 assert.match(ui,/Camiones solicitados hoy/);assert.match(ui,/no acredita carga/);
 assert.match(ui,/\/dashboard\/produccion\/despachos#novedades-despacho/);
});

test('only reported safety risks are critical; downtime, dispatch requests and data gaps stay noncritical',async()=>{
 const f={...base,operations:{status:'available',dispatch:{qualityRequest:{}},equipment:[{mine:'Don Jaime',status:'reported',date:'2026-12-24',out:4,risks:[]},{mine:'Peumo',status:'reported',date:'2026-12-24',out:1,risks:[]},{mine:'San Pedro',status:'reported',date:'2026-12-24',out:1,risks:['Fuga de combustible reportada','Falta sistema hombre muerto']}]}};
 const actions=executiveActions(f);assert.equal(actions.filter(a=>a.critical).length,1);
 assert.equal(actions.filter(a=>executiveActionMatches(a,'critical',null))[0].area,'Minas / Mantenimiento');
 assert.equal(actions.filter(a=>executiveActionMatches(a,'priority',null)).length,4);
 assert.equal(executiveActionGroups(actions).reduce((n,g)=>n+g.critical,0),1);
 assert.ok(actions.every(a=>a.cta&&a.href));
 const {readFile}=await import('node:fs/promises');const ui=await readFile('components/dashboard/executive-focus.tsx','utf8');const agenda=await readFile('components/dashboard/general-management-home.tsx','utf8');
 assert.match(ui,/action.critical\?'text-destructive'/);assert.doesNotMatch(ui,/action.tone==='urgent'\?'text-destructive'/);
 assert.doesNotMatch(ui,/urgentCount\?'text-destructive/);assert.match(ui,/criticalCount>0&&<button/);
 const outage=ui.split('r.out>0&&anchor?')[1].split(':<span>')[0];assert.doesNotMatch(outage,/text-destructive/);
 assert.doesNotMatch(agenda,/overdueCount\?'text-destructive|row.overdue\?'font-medium text-destructive/);
});

test('initial summary is three actions unless more critical warnings must remain visible',()=>{
 const action=(id,critical=false)=>({id,critical});
 const rows=[action('routine-a'),action('critical-a',true),action('routine-b'),action('critical-b',true),action('routine-c')];
 assert.deepEqual(executiveInitialActions(rows).map(a=>a.id),['critical-a','critical-b','routine-a']);
 const many=[action('routine'),...Array.from({length:5},(_,i)=>action('critical-'+i,true))];
 assert.equal(executiveInitialActions(many).length,5);
 assert.ok(executiveInitialActions(many).every(a=>a.critical));
 assert.deepEqual(executiveInitialActions([]),[]);
 assert.deepEqual(executiveInitialActions(rows.slice(0,1)),rows.slice(0,1));
 assert.equal(rows.length,5);
});
test('full list and original filters remain reachable and collapse restores the summary',async()=>{
 const {readFile}=await import('node:fs/promises');const ui=await readFile('components/dashboard/executive-focus.tsx','utf8');
 assert.match(ui,/useState\(false\)/);
 assert.match(ui,/expanded\?actions\.filter[\s\S]+:executiveInitialActions\(actions\)/);
 assert.match(ui,/aria-expanded=\{expanded\}/);assert.match(ui,/aria-controls="gerencia-lista-acciones"/);
 assert.match(ui,/id="gerencia-lista-acciones"/);assert.match(ui,/Ver todas/);
 assert.match(ui,/setExpanded\(value=>!value\);selectPriority\('all'\)/);
 assert.match(ui,/expanded&&actions.length>0/);
 assert.match(ui,/críticas en total/);
});

test('operational signals specify evidence needed without inventing responsibility, deadline or closure',()=>{
 const f={...base,environment:{status:'available',items:[{key:'p1',label:'P1',state:'in_progress',stale:false},{key:'p2',label:'P2',state:'unknown',stale:false}]},metallurgy:{status:'available',grade:{date:'2026-12-27',shifts:[{shift:'A',balanceIncomplete:true}]}},operations:{status:'available',dispatch:{qualityRequest:{}},equipment:[{mine:'San Pedro',status:'reported',date:'2026-12-24',out:1,risks:['Fuga']},{mine:'Don Jaime',status:'reported',date:'2026-12-23',out:4,risks:[]}]}};
 const rows=executiveActions(f);
 assert.equal(rows.length,6);
 for(const row of rows){
  const follow=executiveFollowUp(row);
  assert.equal(follow.responsible,null);assert.equal(follow.dueDate,null);assert.equal(follow.closureEvidence,null);
  assert.ok(follow.requiredEvidence.length>20);assert.ok(row.href);
 }
 assert.equal(executiveFollowUp(rows[0]).state,'Verificación operacional');
 assert.match(executiveFollowUp(rows[0]).requiredEvidence,/Inspección/);
 assert.match(executiveFollowUp(rows.find(r=>r.id==='environment-working')).requiredEvidence,/término de limpieza/);
 assert.equal(executiveFollowUp(rows.find(r=>r.id==='grade')).state,'Revisión de datos');
});
