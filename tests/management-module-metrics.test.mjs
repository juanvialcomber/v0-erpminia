import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {managementMetricUrls,readManagementMetric,dashboardDestinations} from '../lib/dashboard/management-module-metrics.mjs';
import {countDashboardStates,hasExplicitDashboardTestTag,STOCK_COUNT_DASHBOARD_STAGES,WORK_ORDER_DASHBOARD_STAGES} from '../lib/dashboard/module-dashboard-counts.mjs';

const now=Date.parse('2026-01-02T12:00:00Z');
const generatedAt=new Date(now).toISOString();
const finance={source:'motil_invoice_handoff',total:5,awaitingApproval:2,awaitingEvidenceOrCorrection:3,awaitingReceipt:1,generatedAt};
const procurement={source:'motil_procurement_intake',active:0,stages:{draft:0,submitted:0,quoted:0},generatedAt};
const warehouse={source:'motil_central_physical_counts',warehouse:'002',windowDays:30,total:6,
  stages:{pending:3,approved_for_opening:2,recount_required:1},generatedAt};
const maintenance={source:'motil_work_orders',visibility:'workshop',total:7,stages:{open:2,planned:1,in_progress:4},generatedAt};

test('native module breakdowns are distinct, add up exactly and preserve verified zero',()=>{
  for(const [key,raw,counts] of [['finance',finance,[2,1,2]],['procurement',procurement,[0,0,0]],
    ['warehouse',warehouse,[3,1,2]],['maintenance',maintenance,[2,1,4]]]){
    const metric=readManagementMetric(key,raw,now);
    assert.deepEqual(metric.detail.map(item=>item.count),counts);
    assert.equal(metric.total,counts.reduce((a,b)=>a+b,0));
  }
  assert.match(readManagementMetric('maintenance',maintenance,now).context,/taller/);
  assert.match(readManagementMetric('warehouse',warehouse,now).context,/no modifica el saldo/);
  assert.equal(readManagementMetric('warehouse',maintenance,now),null);
  assert.equal(readManagementMetric('legal',finance,now),null);
  assert.equal(dashboardDestinations.warehouse,'/dashboard/bodega/conteo-motil');
  for(const path of Object.values(managementMetricUrls))assert.doesNotMatch(path,/gantt|laudus|uat/i);
});

test('truncation, inconsistent counts, wrong warehouse, broken timestamps and unverified scope do not pass',()=>{
  for(const patch of [null,{total:4},{total:'5'},{awaitingApproval:-1},{awaitingReceipt:4},{generatedAt:null},
    {generatedAt:new Date(now-11*60_000).toISOString()},{generatedAt:new Date(now+2*60_000).toISOString()}])
    assert.equal(readManagementMetric('finance',patch&&{...finance,...patch},now),null);
  assert.equal(readManagementMetric('procurement',{...procurement,active:null},now),null);
  assert.equal(readManagementMetric('procurement',{...procurement,active:1},now),null);
  for(const patch of [{warehouse:'003'},{windowDays:7},{total:100},{stages:{pending:3}}])
    assert.equal(readManagementMetric('warehouse',{...warehouse,...patch},now),null);
  assert.equal(readManagementMetric('maintenance',{...maintenance,visibility:'unknown'},now),null);
  assert.equal(readManagementMetric('maintenance',{...maintenance,stages:{...maintenance.stages,in_progress:3}},now),null);
});

test('server state counter preserves closed coverage and filters explicitly tagged records rather than real word fragments',()=>{
  const rows=[{id:'a',status:'planned',title:'Mantención general'}, {id:'b',status:'open',title:'UAT – fila de prueba'},
    {id:'c',status:'in_progress',title:'Prueba de motor'}];
  const count=(data,exact=data.length,error=null)=>countDashboardStates({data,count:exact,error},
    WORK_ORDER_DASHBOARD_STAGES,row=>row.status,row=>hasExplicitDashboardTestTag(row.title));
  assert.deepEqual(count(rows),{total:2,counts:{planned:1,open:0,in_progress:1}});
  assert.equal(count(rows,1001),null);
  assert.equal(count(rows,null),null);
  assert.equal(count(rows,3,Error()),null);
  assert.equal(count([...rows,rows[0]]),null);
  assert.equal(count([...rows,{id:'d',status:'unknown'}]),null);
  assert.ok(hasExplicitDashboardTestTag('[QA] conteo'));
  assert.ok(!hasExplicitDashboardTestTag('control de presión y torque','Test de presión hidráulica'));
  assert.deepEqual(countDashboardStates({data:[],count:0,error:null}, STOCK_COUNT_DASHBOARD_STAGES,row=>row.decision),
    {total:0,counts:{pending:0,approved_for_opening:0,recount_required:0}});
});

test('protected summary projections stay inside module boundaries',()=>{
  const src=path=>readFileSync(path,'utf8');
  const financeRoute=src('app/api/finance/payables/next-actions/route.ts');
  const comprasRoute=src('app/api/procurement/operational-pipeline/route.ts');
  for(const route of [financeRoute,comprasRoute]){
    assert.match(route,/access\.organizationId\s*!==\s*(context\.organizationId|org)/);
    assert.match(route,/private, no-store/);
    assert.ok(route.indexOf('requireModuleAccess(request,')<route.indexOf("'resumen-gerencia'"));
  }
  assert.match(financeRoute,/MODULE_KEYS\.FIN_FINANZAS/);
  assert.match(financeRoute,/scopedOrderIds\(db,org\)/);
  assert.match(financeRoute,/buildMotilPaymentHandoff[\s\S]+source:'motil_invoice_handoff', total:rows.length/);
  assert.match(comprasRoute,/MODULE_KEYS\.FIN_COMPRAS/);
  assert.match(comprasRoute,/\.eq\('organization_id', context.organizationId\)\.eq\('evidence_scope','operational'\)/);
  const stock=src('app/api/bodega/motil-counts/route.ts').split('const search = String')[0];
  assert.match(stock,/MODULE_KEYS\.BODEGA_INVENTARIO/);
  assert.match(stock,/\.eq\('code', '002'\)/);
  assert.match(stock,/\.eq\('organization_id',context.organizationId\)\.eq\('warehouse_id',warehouse.id\)/);
  assert.doesNotMatch(stock,/createSignedUrl|laudus/i);
  const orders=src('app/api/maintenance/work-orders/route.ts').split("=== 'resumen-gerencia'")[1].split('if (executionWithoutPerson) {')[0];
  assert.match(orders,/MODULE_KEYS\.MANT_OPERACIONES,MODULE_KEYS\.MANT_GERENCIAL/);
  assert.match(orders,/\.eq\('organization_id',context.organizationId\)\.not\('created_by','is',null\)/);
  assert.match(orders,/workshopHeadOrderFilter\(workshopScope\)/);
  assert.match(orders,/dashboard\.eq\('assigned_person_id',executionScope.personId\)/);
  const card=src('components/dashboard/management-module-summary.tsx');
  assert.match(card,/\[managementMetricUrls\[module.key\],\.\.\.session\]/);
  assert.match(card,/!error\?readManagementMetric/);
  assert.match(card,/aria-hidden="true" className="flex h-2.5/);
});

test('compact Gerencia cards keep actionable nonzero attention and hide only optional detail',()=>{
  const ui=readFileSync('components/dashboard/management-module-summary.tsx','utf8');
  assert.match(ui,/attention=metric\?\.detail\.filter\(item=>item.tone==='attention'&&item.count>0\)/);
  assert.match(ui,/attention\.map\(item=><Link key=\{item.label\} href=\{item.href\?\?destination\}/);
  assert.match(ui,/Desglose y alcance/);assert.doesNotMatch(ui,/min-h-64/);
  const coverage=readFileSync('components/dashboard/gerencia-project-evidence-coverage.tsx','utf8');
  assert.match(coverage,/projectEvidenceFocusHref\(snapshot.cut,row.key,canOpen,projectChileDate\(\)\)/);
  assert.match(coverage,/Tu cuenta tiene acceso al resumen, no al expediente/);
  assert.match(coverage,/Actualizar cobertura/);
});

test('area navigation uses one module entry, clear permitted-only scope and brand tokens',()=>{
 const ui=readFileSync('components/dashboard/management-module-summary.tsx','utf8');
 assert.match(ui,/Áreas de trabajo/);assert.match(ui,/leading.length>0&&<h3[^>]*>Otras áreas/);
 assert.match(ui,/href=\{destination\} prefetch=\{false\} aria-label=\{'Abrir '\+module.label\}/);
 assert.doesNotMatch(ui,/Ver módulo|Más módulos|bg-amber-|bg-emerald-|bg-slate-/);
 assert.match(ui,/module.detail/);assert.match(ui,/min-h-14/);
 const project=readFileSync('components/dashboard/gerencia-project-evidence-coverage.tsx','utf8');
 assert.match(project,/if\(!error&&data\?\.status==='not_enabled'\)return null/);
 assert.doesNotMatch(project,/bg-amber-|bg-emerald-|bg-slate-/);
 assert.match(project,/aria-label=\{'Ver proyectos visibles: '\+row.label\}/);
});
