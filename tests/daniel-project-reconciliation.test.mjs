import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  reconcileInvestmentRows, normalizedLabelHash, EXPECTED_INVESTMENT_ROWS,
} from '../lib/project-control/daniel-reconciliation.ts';
import { previewBudgetRows, BUDGET_HEADERS } from '../lib/project-control/daniel-budget-preview.ts';

const cell=(row,label,formula)=>({source_row:row,source_values:{cells:{['A'+row]:{value:label,formula},['B'+row]:{value:999999}}}});
const center=(id,code,name,active=true,validation='valid')=>({id,cost_center_code:code,name,center_type:'project',is_active:active,validation_status:validation});
const water=center('a','7-2','Sistema de agua Sitio A');
const camp=center('b','7-4','Construcción Campamento Sitio B');
const p=(id,project_name)=>({id,project_name,requesting_area:'Ingeniería',contract_count:1});
const source=[cell(53,'Sistema de agua Sitio A'),cell(54,'Mejoras Campamento Sitio B')];
const rules=[{labelHash:normalizedLabelHash('Sistema de agua Sitio A'),code:'7-2',centerHash:normalizedLabelHash(water.name),basis:'correspondencia nominal',reason:'Nombre'}, {labelHash:normalizedLabelHash('Mejoras Campamento Sitio B'),code:'7-4',centerHash:normalizedLabelHash(camp.name),basis:'alcance a revisar',reason:'Alcance'}];
const reconcile=(rows,projects,centers)=>reconcileInvestmentRows(rows,projects,centers,rules);

test('always accounts for all 19 expected cells and excludes source amounts',()=>{
  const rows=reconcile(source,[],[water,camp]);
  assert.equal(rows.length,EXPECTED_INVESTMENT_ROWS);
  assert.equal(rows[0].cell,'A45');
  assert.equal(rows.at(-1).cell,'A63');
  assert.equal(rows.filter(r=>r.evidence==='reported').length,2);
  assert.equal(rows.find(r=>r.row===45).label,null);
  assert.doesNotMatch(JSON.stringify(rows),/999999/);
});

test('center suggestions are explicit, active and guarded by source labels',()=>{
  const rows=reconcile(source,[],[water,camp]);
  assert.equal(rows.find(r=>r.row===53).center.code,'7-2');
  assert.equal(rows.find(r=>r.row===53).center.basis,'correspondencia nominal');
  assert.equal(rows.find(r=>r.row===54).center.basis,'alcance a revisar');
  assert.equal(reconcile([cell(53,'Proyecto de agua distinto')],[],[water]).find(r=>r.row===53).center,null);
  assert.equal(reconcile(source,[],[{...water,name:'Proyecto totalmente distinto'}]).find(r=>r.row===53).center,null);
  assert.equal(reconcile(source,[],[{...water,is_active:false}]).find(r=>r.row===53).center,null);
  assert.equal(reconcile(source,[],[{...water,validation_status:'review'}]).find(r=>r.row===53).center,null);
  assert.equal(reconcile(source,[],[water,{...water,id:'duplicate'}]).find(r=>r.row===53).center,null);
});

test('duplicate, formula or blank source cells remain unverified',()=>{
  const rows=reconcile([cell(45,'A'),cell(45,'B'),cell(46,'Formula','=B46'),cell(47,' ')],[],[]);
  for (const row of rows.slice(0,3)) assert.equal(row.evidence,'missing_or_ambiguous');
});

test('nominal candidate does not conflate different projects or contract scopes',()=>{
  const rows=reconcile([cell(51,'Obra de canal'),cell(53,'Sistema de agua Sitio A')],[
    p('unrelated','EP-03 · Estudio de canal (Pago Directo)'),
    p('candidate','IO-01 · Sistema de agua Sitio A (Pago Directo)'),
  ],[water]);
  assert.deepEqual(rows.find(r=>r.row===51).projectCandidates,[]);
  assert.deepEqual(rows.find(r=>r.row===53).projectCandidates.map(item=>item.id),['candidate']);
  assert.equal(rows.find(r=>r.row===53).projectCandidates[0].contractCount,1);
});

const budget=(...lines)=>[[...BUDGET_HEADERS],...lines];
test('valid budget preview sums integer CLP exactly and preserves reference',()=>{
  const preview=previewBudgetRows(budget([2027,'7-2','900000000000000','Acta A'],[2027,'7-4',100,'Acta B']),2027,[water,camp]);
  assert.deepEqual(preview.errors,[]);
  assert.equal(preview.totalClp,'900000000000100');
  assert.equal(preview.lines[0].sourceReference,'Acta A');
});

test('a source formula blocks total even if its cached number is numeric',()=>{
  const preview=previewBudgetRows(budget([2027,'7-2',100,'Acta']),2027,[water],['C2']);
  assert.equal(preview.totalClp,null);
  assert.equal(preview.lines.length,0);
  assert.match(preview.errors[0],/fórmulas/);
});

test('missing/duplicate/ambiguous identities and wrong year are never approved',()=>{
  for (const [rows,centers] of [
    [budget([2027,'7-2',100,'Acta'],[2027,'7-2',100,'Acta']),[water]],
    [budget([2027,'7-2',100,'Acta']),[water,{...water,id:'dup'}]],
    [budget([2027,'99',100,'Acta']),[water]],
    [budget([2028,'7-2',100,'Acta']),[water]],
    [budget([2027,'7-2',100,'']),[water]],
    [budget([2027,'7-2',-100,'Acta']),[water]],
    [budget([2027,'7-2',1.25,'Acta']),[water]],
    [budget([2027,'7-2','1.000','Acta']),[water]],
    [budget([2027,7,100,'Acta']),[water]],
    [budget([2027,'7-2',9999999999999999,'Acta']),[water]],
    [budget(),[water]],
    [[['other','center','amount','ref'],[2027,'7-2',100,'Acta']],[water]],
  ]) {
    const preview=previewBudgetRows(rows,2027,centers);
    assert.ok(preview.errors.length>0);
    assert.equal(preview.totalClp,null);
  }
});

test('route retains shared actor-and-organization gate before any reconciliation source reads',()=>{
  const route=readFileSync(new URL('../app/api/project-control/portfolio/route.ts',import.meta.url),'utf8');
  const source=readFileSync(new URL('../lib/project-control/daniel-reconciliation-source.ts',import.meta.url),'utf8');
  assert.ok(route.indexOf("rpc('project_control_portfolio_v1'") < route.indexOf('await readDanielReconciliation(context, data)'));
  assert.match(route,/p_organization_id: context.organizationId/);
  assert.match(route,/p_actor_id: context.userId/);
  assert.match(route,/data.area !== 'finance' && data.area !== 'engineering'/);
  assert.match(source,/danielMasterSource\(context\)/);
  assert.match(source,/eq\('organization_id', tenant\)/);
  assert.match(source,/eq\('organization_id',tenant\)/);
  assert.doesNotMatch(source,/\.(insert|upsert|update|delete)\(/);
  assert.doesNotMatch(route,/export async function (POST|PATCH|DELETE)/);
});

test('Legal retains existing portfolio without receiving dual-module reconciliation',()=>{
  const portfolio=readFileSync(new URL('../components/project-control/shared-project-portfolio.tsx',import.meta.url),'utf8');
  const panel=readFileSync(new URL('../components/project-control/daniel-reconciliation-panel.tsx',import.meta.url),'utf8');
  assert.match(portfolio,/data.area==='finance'\|\|data.area==='engineering'\?<DanielReconciliationPanel/);
  assert.match(panel,/area==='finance'\?<BudgetImportPreview/);
  assert.match(panel,/Propuesta sin confirmar/);
  assert.match(panel,/No crean proyectos/);
  assert.match(panel,/cellFormula:true/);
  assert.match(portfolio,/event.target!==event.currentTarget/);
  assert.match(panel,/event.target!==event.currentTarget/);
});
