import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {projectContractDeadlines} from '../lib/legal/management-contract-deadlines.mjs';
import {readManagementMetric} from '../lib/dashboard/management-module-metrics.mjs';

const now=new Date('2026-01-02T01:30:00Z'); // Jan 1 in Chile
const org='tenant';
const row=(id,due_at,other={})=>({id,due_at,source_module:'contratos',source_type:'contract_review',source_id:'c'+id,
  organization_id:org,status:'in_review',title:'Caso operativo',legal_owner:null,operational_owner:null,...other});
const contract=(id,other={})=>({id:'c'+id,organization_id:org,title:'Contrato operativo',contract_number:'REF-'+id,contractor_name:null,...other});
const get=(data,sources,patch={})=>projectContractDeadlines({data,count:data.length,error:null,...patch},{data:sources,error:null},now);

test('classifies case dates against a Chile calendar day including today, day seven and date missing',()=>{
  const rows=[row('a','2025-12-31'),row('b','2026-01-01'),row('c','2026-01-08'),row('d','2026-01-09'),row('e',null)];
  const projected=get(rows,rows.map(r=>contract(r.id)));
  assert.equal(projected.asOf,'2026-01-01');
  assert.deepEqual(projected.stages,{overdue:1,due_soon:2,later:1,unset:1});
  const tile=readManagementMetric('legal',projected,now.getTime());
  assert.equal(tile.total,5);
  assert.deepEqual(tile.detail.map(x=>x.count),[1,2,1,1]);
  assert.match(tile.detail[0].href,/legal\/plazos-contractuales\?plazo=overdue$/);
});

test('rejects incomplete or cross-tenant evidence, duplicates, invalid date and alien workflow',()=>{
  const a=row('a','2026-01-03');
  assert.equal(get([a],[]),null);
  assert.equal(get([a],[contract('a',{organization_id:'other'})]),null);
  assert.equal(get([a,a],[contract('a')]),null);
  assert.equal(get([a],[contract('a'),contract('a')]),null);
  assert.equal(get([{...a,source_module:'hse'}],[contract('a')]),null);
  assert.equal(get([{...a,source_type:'compliance_event'}],[contract('a')]),null);
  assert.equal(get([{...a,status:'closed'}],[contract('a')]),null);
  assert.equal(get([{...a,due_at:'2026-02-30'}],[contract('a')]),null);
  assert.equal(get([a],[contract('a')],{count:951}),null);
  assert.equal(readManagementMetric('legal',{...get([],[]),asOf:'2025-12-31'},now.getTime()),null);
});

test('excludes tagged UAT/mock cases and contracts without erasing an actual operational case',()=>{
  const rows=[row('a',null),row('b',null,{title:'UAT-01'}),row('c',null,{metadata:{is_test:true}}),
    row('d',null),row('e',null,{title:'Prueba de compresor según contrato'})];
  const projected=get(rows,[contract('a'),contract('b'),contract('c'),contract('d',{contractor_name:'UAT-PROVEEDOR'}),contract('e')]);
  assert.equal(projected.total,2);
  assert.deepEqual(projected.rows.map(c=>c.id),['a','e']);
  assert.deepEqual(get([],[]).stages,{overdue:0,due_soon:0,later:0,unset:0});
});

test('requires Legal grants on both surfaces and reports only summary in Gerencia, without writes or auto-sync',()=>{
  const file=path=>readFileSync(path,'utf8');
  const api=file('app/api/legal/cases/contract-deadlines/route.ts');
  assert.match(api,/requireModuleAccess\(request,MODULE_KEYS.LEGAL_MODULO\)/);
  assert.match(api,/access\.organizationId!==context\.organizationId\|\|access\.user\.id!==context\.userId/);
  assert.match(api,/\.eq\('organization_id',org\)\.eq\('source_module','contratos'\)/);
  assert.match(api,/\.eq\('organization_id',org\)\.in\('id'/);
  assert.match(api,/'resumen-gerencia'\?summary:\{\.\.\.summary,rows\}/);
  assert.doesNotMatch(api,/export async function (POST|PATCH|DELETE)|\.insert\(|\.update\(/);
  const review=file('components/dashboard/contract-deadlines-review.tsx');
  assert.match(review,/canView\('legal_modulo'\)/);
  assert.match(review,/row.timing===filter/);
  assert.doesNotMatch(review,/method:\s*'POST'|cases\/sync/);
  assert.match(file('components/dashboard/management-module-summary.tsx'),/item.key!=='legal'\|\|item.href==='\/dashboard\/legal'/);
});
