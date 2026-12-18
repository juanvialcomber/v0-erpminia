import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {managementMetricUrls,readManagementMetric} from '../lib/dashboard/management-module-metrics.mjs';

const now=Date.parse('2026-01-02T12:00:00Z');
const generatedAt=new Date(now).toISOString();
const finance={source:'motil_invoice_handoff',total:3,awaitingApproval:1,awaitingEvidenceOrCorrection:2,generatedAt};
const procurement={source:'motil_procurement_intake',active:0,generatedAt};

test('operational summaries expose only their own module, including verified zero',()=>{
  const result=readManagementMetric('finance',finance,now);
  assert.equal(result.total,3);
  assert.deepEqual(result.detail.map(item=>item.count),[2,1]);
  assert.equal(readManagementMetric('procurement',procurement,now).total,0);
  assert.equal(readManagementMetric('legal',finance,now),null);
  assert.equal(readManagementMetric('procurement',finance,now),null);
  assert.equal(Object.keys(managementMetricUrls).length,2);
  for(const path of Object.values(managementMetricUrls))assert.doesNotMatch(path,/gantt|laudus|uat/i);
});

test('partial, malformed and stale data never look like healthy or zero live totals',()=>{
  for(const patch of [null,{total:4},{total:'3'},{awaitingApproval:-1},{generatedAt:null},
    {generatedAt:new Date(now-11*60_000).toISOString()},{generatedAt:new Date(now+2*60_000).toISOString()}]) {
    assert.equal(readManagementMetric('finance',patch&&{...finance,...patch},now),null);
  }
  assert.equal(readManagementMetric('procurement',{...procurement,active:null},now),null);
});

test('summary projections preserve existing tenant and module checks and do not return line items',()=>{
  const forPath=path=>readFileSync(path,'utf8');
  const financeRoute=forPath('app/api/finance/payables/next-actions/route.ts');
  const comprasRoute=forPath('app/api/procurement/operational-pipeline/route.ts');
  for(const route of [financeRoute,comprasRoute]){
    assert.match(route,/access\.organizationId\s*!==\s*(context\.organizationId|org)/);
    assert.match(route,/private, no-store/);
    assert.ok(route.indexOf('requireModuleAccess(request,')<route.indexOf("'resumen-gerencia'"));
  }
  assert.match(financeRoute,/MODULE_KEYS\.FIN_FINANZAS/);
  assert.match(financeRoute,/scopedOrderIds\(db,org\)/);
  assert.match(financeRoute,/buildMotilPaymentHandoff[\s\S]+source:'motil_invoice_handoff', total:rows.length/);
  assert.match(comprasRoute,/MODULE_KEYS\.FIN_COMPRAS/);
  assert.match(comprasRoute,/scopedIntakeCount\(context.supabase, context.organizationId\)\s*\.in\('status', \['draft','submitted','quoted'\]\)/);
  const scope=forPath('lib/procurement/scoped-operational-evidence.ts');
  assert.match(scope,/function scopedIntakeCount\(db: Db, org: string, scope: Scope = 'operational'\)/);
  const component=forPath('components/dashboard/management-module-summary.tsx');
  assert.match(component,/\[managementMetricUrls\[module.key\],\.\.\.session\]/);
  assert.match(component,/!error\?readManagementMetric/);
});
