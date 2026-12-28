import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import { buildGeneralManagementAgenda,generalManagementMode,generalManagementAreaLinks,isGeneralManagerCargo,personalCommitmentHref,personalCommitmentRows } from '../lib/dashboard/general-management.mjs';

const manager={ready:true,hasCargo:true,cargoId:'ceo',cargoName:'  GERÉNTE   GENERAL  ',userId:'p1',organizationId:'o1',isAdmin:false,role:'viewer'};
const day='2026-12-18',now=Date.parse('2026-12-18T20:35:00Z'),commitId='00000000-0000-4000-8000-000000000013';
const task=(task_key,other={})=>({task_key,cargo_id:'ceo',title:task_key,domain:'inventory',responsibility:'owner',severity:'warning',status:'pending',...other});
const inbox=(tasks=[],other={})=>({profile:{cargoId:'ceo'},coverageAvailable:true,tasks,generatedAt:'2026-12-18T20:34:00Z',...other});
const commitment=(other={})=>({id:commitId,assignee_profile_id:'p1',title:'Cierre requerido',domain:'coordination',priority:'high',status:'blocked',due_date:'2026-12-17',source_reference:'module:coordination:test',...other});
const own=(items=[],other={})=>({scope:'mine',items,...other});
const build=(a,b)=>buildGeneralManagementAgenda({inbox:a,commitments:b,cargoId:'ceo',userId:'p1',day,now});

test('only verified Gerencia General gets the home; admin review never impersonates another cargo',()=>{
  assert.equal(generalManagementMode(manager),'general_manager');
  assert.equal(isGeneralManagerCargo('Gerenta general'),true);
  assert.equal(generalManagementMode({...manager,cargoName:'Gerente de Operaciones'}),null);
  assert.equal(generalManagementMode({...manager,cargoName:'Gerente de Finanzas',role:'manager'}),null);
  assert.equal(generalManagementMode({...manager,cargoName:'TODOS LOS CARGOS',isAdmin:true,role:'superadmin'}),'admin_review');
  for(const access of [{ready:false},{hasCargo:false},{organizationId:null},{userId:null},{cargoId:null}])
    assert.equal(generalManagementMode({...manager,...access}),null);
  assert.equal(generalManagementMode({...manager,cargoName:'Otros',isAdmin:true,role:'viewer'}),null);
});

test('role-scoped priorities exclude support, completed and snoozed tasks and retain the exact source link',()=>{
  const a=build(inbox([
    task('monitor'),task('critical',{severity:'critical',responsibility:'escalation',module_route:'/dashboard/produccion?e=12'}),
    task('untrusted',{module_route:'https://external.test/dashboard/x'}),
    task('closed',{status:'completed'}),task('deferred',{visible_now:false}),task('support',{responsibility:'support'}),
    task('priority', {due_at:'2026-12-18T16:00:00Z'}),
  ]),own([commitment()]));
  assert.equal(a.rows.length,5);
  assert.equal(a.rows[0].id,'inbox:critical');
  assert.equal(a.rows[0].href,'/dashboard/produccion?e=12');
  assert.equal(a.rows[1].id,'commitment:'+commitId);
  assert.equal(a.rows[1].href,'/dashboard/acciones?compromiso='+commitId);
  assert.equal(a.rows.find(x=>x.id==='inbox:untrusted').href,'/dashboard/acciones');
  assert.equal(a.rows.some(x=>x.id==='inbox:support'),false);
  assert.equal(a.inboxState,'available');
  assert.equal(a.commitmentState,'available');
});

test('coverage gaps cannot be reported as zero, and another cargo or teammate never appears',()=>{
  const incomplete=build(inbox([task('verified')],{coverageWarnings:['partial']}),own([],{feature_available:false}));
  assert.equal(incomplete.inboxState,'partial');assert.equal(incomplete.commitmentState,'unavailable');assert.equal(incomplete.rows.length,1);
  const foreign=build(inbox([task('other',{cargo_id:'other'})]),own([commitment({assignee_profile_id:'other'})]));
  assert.equal(foreign.inboxState,'unavailable');assert.equal(foreign.commitmentState,'unavailable');assert.deepEqual(foreign.rows,[]);
  const team=build(inbox([],{degraded:true}),own([commitment()],{scope:'team'}));
  assert.deepEqual(team.rows,[]);assert.equal(team.inboxState,'unavailable');assert.equal(team.commitmentState,'unavailable');
  assert.equal(build(inbox([],{coverageAvailable:false}),own([])).inboxState,'unavailable');
  assert.equal(build(inbox([{...task('invalid-date'),due_at:'2026-00-30T99:00:00Z'}]),own([commitment({due_date:'2026-02-30'})])).rows.some(r=>r.overdue),false);
});

test('area links follow module grants and never send Gerencia to the Gantt',()=>{
  const granted=generalManagementAreaLinks(key=>key==='fin_finanzas'||key==='legal_modulo');
  assert.deepEqual(granted.map(item=>item.label),['Finanzas','Proyectos e inversiones','Legal']);
  assert.deepEqual(generalManagementAreaLinks(()=>false),[]);
  assert.ok(generalManagementAreaLinks(()=>true).every(item=>!item.href.includes('gantt')));
  assert.equal(generalManagementAreaLinks(key=>key==='legal_eecc')[0].href,'/dashboard/legal/contratistas-documentos');
  const component=readFileSync('components/dashboard/general-management-home.tsx','utf8');
  assert.match(component,/\['\/api\/actions\/inbox',\.\.\.sessionKey\]/);
  assert.match(component,/\['\/api\/actions\/commitments',\.\.\.sessionKey\]/);
  assert.match(component,/Vista de administración: la agenda corresponde a tu cuenta/);
  assert.match(component,/!loading&&complete&&!agenda\.rows\.length/);
  const today=component.indexOf('aria-labelledby="gerencia-intervencion"');
  const modules=component.indexOf('<ManagementModuleSummary');
  assert.ok(today>=0 && modules>=0,'personal agenda and module summaries remain present');
  assert.match(component,/complete&&!loading&&agenda\.rows\.length>0\?<dl aria-label="Resumen de la agenda"/);
  assert.match(component,/row\.href==='\/dashboard\/acciones'\?'Ver en bandeja':'Abrir antecedente'/);
  assert.doesNotMatch(component,/scope=team|executive-escalations|method:['"]POST|gantt-performance/);
});

test('the separate personal agenda does not import Gantt reviews or Gantt-routed tasks',()=>{
  const a=build(inbox([
    task('gantt-review:example'),
    task('planning-route',{module_route:'/dashboard/gerencia/avance-gantt'}),
    task('planning-focus',{module_route:'/dashboard/acciones?ganttCommitment=1'}),
    task('module-route',{module_route:'/dashboard/bodega/recepciones'}),
  ]),own([commitment({source_reference:'gantt-review:test'})]));
  assert.deepEqual(a.rows.map(row=>row.id),['inbox:module-route']);
});

test('Gerencia distinguishes actual assignments from escalations and can combine them with urgency',()=>{
 const agenda=build(inbox([task('mine'),task('escalation',{responsibility:'escalation',severity:'critical'})]),own([commitment()]));
 assert.equal(agenda.rows.filter(r=>r.kind!=='escalation').length,2);
 assert.equal(agenda.rows.filter(r=>r.kind==='escalation').length,1);
 const ui=readFileSync('components/dashboard/general-management-home.tsx','utf8');
 assert.match(ui,/A mi cargo \/ asignados/);assert.match(ui,/Escalaciones para revisar/);
 assert.match(ui,/responsibilityFilter==='own'\?\(row.kind!=='escalation'\|\|row.followUp\):\(row.kind==='escalation'&&!row.followUp\)/);
});

test('personal focus opens exact own commitment and never exposes other or Gantt records',()=>{
 const rows=[commitment(),commitment({id:'00000000-0000-4000-8000-000000000014',assignee_profile_id:'other'}),commitment({id:'00000000-0000-4000-8000-000000000015',source_reference:'gantt-review:secret'})];
 assert.equal(personalCommitmentHref(commitId),'/dashboard/acciones?compromiso='+commitId);
 assert.equal(personalCommitmentHref('invalid&scope=team'),'/dashboard/acciones?scope=mine');
 assert.deepEqual(personalCommitmentRows({scope:'mine',items:rows},commitId,'p1'),[rows[0]]);
 assert.deepEqual(personalCommitmentRows({scope:'mine',items:rows},undefined,'p1'),[rows[0]]);
 assert.deepEqual(personalCommitmentRows({scope:'team',items:rows},commitId,'p1'),[]);
 assert.deepEqual(personalCommitmentRows({scope:'mine',items:rows},'', 'p1'),[]);
 assert.deepEqual(personalCommitmentRows({scope:'mine',items:rows},rows[1].id,'p1'),[]);
 const page=readFileSync('app/dashboard/acciones/page.tsx','utf8');const ui=readFileSync('components/actions/motil-commitments.tsx','utf8');
 assert.match(page,/personalOnly personalCommitmentId=\{personalId\}/);
 assert.match(ui,/\['\/api\/actions\/commitments\?scope=mine',access.organizationId,access.userId\]/);
});
test('data comes first; agenda and urgent actions share one surface below it; source outage does not hide agenda',()=>{
 const ui=readFileSync('components/dashboard/general-management-home.tsx','utf8');
 const focus=readFileSync('components/dashboard/executive-focus.tsx','utf8');
 assert.match(ui,/ExecutiveFocus session=\{sessionKey\} agenda=\{agendaPanel\} dataSections=\{dataPanel\} periodSummary=\{periodPanel\}/);
 assert.match(focus,/return <>\{periodSummary\}<section aria-labelledby="executive-focus-title"/);
 assert.ok(focus.indexOf('aria-label="Cifras operacionales del corte"')<focus.lastIndexOf('{dataSections}')&&focus.lastIndexOf('{dataSections}')<focus.indexOf('aria-label="Acciones prioritarias"')&&focus.indexOf('aria-label="Acciones prioritarias"')<focus.lastIndexOf('{agenda}'));
 assert.match(ui,/href="#gerencia-acciones"/);
 assert.match(focus,/xl:grid-cols-/);assert.match(focus,/tone="warning"[\s\S]+\{dataSections\}<div id="gerencia-acciones"[\s\S]+\{agenda\}<\/div><\/>/);
 const coverage=readFileSync('components/dashboard/gerencia-project-evidence-coverage.tsx','utf8');assert.match(coverage,/if\(!error&&data\?\.status==='not_enabled'\)return null/);
});


test('Gerencia home removes irrelevant global chrome, preserving other modules and its explicit cut selector',()=>{
 const shell=readFileSync('components/layout/dashboard-shell.tsx','utf8'),provider=readFileSync('components/dashboard/dashboard-period-provider.tsx','utf8');
 assert.match(shell,/const executiveHome = pathname === '\/dashboard\/gerencia'/);
 assert.match(shell,/!executiveHome && <GlobalWeatherBanner/);
 assert.match(provider,/const executiveHome=pathname==='\/dashboard\/gerencia'/);
 assert.match(provider,/const raw=executiveHome\?null:searchParams.get\('month'\)/);
 assert.match(provider,/if\(executiveHome\)return/);
 assert.match(provider,/pathname.startsWith\('\/dashboard\/mensajes'\) \|\| executiveHome/);
 const board=readFileSync('components/dashboard/minas-planta-board.tsx','utf8');
 assert.match(board,/Consultar mes/);
});

test('follow-up uses the existing authorized assignee, source, due date and resolution receipt',()=>{
 const active=commitment({assignee_name:'Nombre real',resolution_note:'Pendiente respuesta técnica',updated_at:'2026-12-18T15:00:00Z'});
 const done=commitment({id:'00000000-0000-4000-8000-000000000014',assignee_name:'Nombre real',status:'done',priority:'critical',resolution_note:'Acta registrada',updated_at:'2026-12-18T17:00:00Z'});
 const noNote=commitment({id:'00000000-0000-4000-8000-000000000015',status:'done',due_date:null,updated_at:'bad'});
 const agenda=build(inbox([task('owner',{cargo_name:'Gerencia General',evidence_summary:'Registro de origen'}),task('review',{responsibility:'escalation',cargo_name:'Gerencia General',evidence_summary:'Aviso'})]),own([active,done,noNote]));
 assert.equal(agenda.rows.length,3);assert.equal(agenda.closedRows.length,2);
 const assigned=agenda.rows.find(r=>r.kind==='commitment');assert.equal(assigned.responsible,'Nombre real');assert.equal(assigned.dueDate,'2026-12-17');assert.equal(assigned.closureNote,'Pendiente respuesta técnica');assert.equal(assigned.evidence,active.source_reference);
 assert.equal(agenda.rows.find(r=>r.id==='inbox:owner').responsible,'Gerencia General');
 assert.equal(agenda.rows.find(r=>r.id==='inbox:review').responsible,null);
 assert.equal(agenda.rows.find(r=>r.id==='inbox:review').evidence,'Aviso');
 assert.equal(agenda.closedRows[0].status,'done');assert.equal(agenda.closedRows[0].severity,'info');assert.equal(agenda.closedRows[0].overdue,false);
 assert.equal(agenda.closedRows[0].closureNote,'Acta registrada');assert.equal(agenda.closedRows[0].closedAt,done.updated_at);assert.equal(agenda.closedRows[1].closureNote,null);assert.equal(agenda.closedRows[1].closedAt,null);
 assert.equal(agenda.closedRows[0].href,personalCommitmentHref(done.id));
});

test('closed history does not leak another actor, Gantt, or disabled/unavailable commitments',()=>{
 const done=commitment({status:'done',resolution_note:'Nota'});
 assert.deepEqual(build(inbox([]),own([done,{...done,assignee_profile_id:'other'}])).closedRows,[]);
 assert.deepEqual(build(inbox([]),own([{...done,source_reference:'gantt-review:secret'}])).closedRows,[]);
 assert.deepEqual(build(inbox([]),own([done],{feature_available:false})).closedRows,[]);
 assert.deepEqual(build(inbox([]),own([done],{scope:'team'})).closedRows,[]);
 const ui=readFileSync('components/dashboard/general-management-home.tsx','utf8');
 assert.match(ui,/estado cerrado no certifica por sí solo la evidencia/);
 assert.match(ui,/agenda.commitmentState==='available'&&<details/);
 assert.match(ui,/row.responsible\?\?'Sin responsable individual verificable'/);
});

test('only a unique explicit source key within the same domain links a pending commitment; source CTA is retained',()=>{
 const c=commitment({source_reference:'notice:123',domain:'inventory',assignee_name:'Responsable verificado',status:'in_progress',resolution_note:'En revisión'});
 const source=task('notice:123',{domain:'inventory',responsibility:'escalation',severity:'critical',module_route:'/dashboard/bodega?notice=123'});
 const a=build(inbox([source]),own([c]));
 assert.equal(a.rows.length,1);
 const row=a.rows[0];
 assert.equal(row.href,source.module_route);assert.equal(row.severity,'critical');assert.equal(row.followUp.href,personalCommitmentHref(c.id));assert.equal(row.followUp.responsible,'Responsable verificado');assert.equal(row.followUp.dueDate,c.due_date);assert.equal(row.followUp.note,'En revisión');assert.equal(row.overdue,true);assert.equal(row.sourceOverdue,false);
 for(const other of [
  {...c,source_reference:'notice:124'},
  {...c,domain:'maintenance'},
  {...c,title:source.title,source_reference:'other'},
 ])assert.equal(build(inbox([source]),own([other])).rows.length,2);
 const duplicate=build(inbox([source]),own([c,{...c,id:'00000000-0000-4000-8000-000000000016'}]));
 assert.equal(duplicate.rows.length,3);assert.equal(duplicate.rows.find(r=>r.id==='inbox:notice:123').followUp,undefined);
 assert.equal(build(inbox([source]),own([c,{...c,status:'done'}])).commitmentState,'unavailable');
 const closed=build(inbox([source]),own([{...c,status:'done'}]));
 assert.equal(closed.rows[0].severity,'critical');assert.equal(closed.rows[0].followUp,undefined);assert.equal(closed.closedRows.length,1);
});
