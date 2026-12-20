import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {exactLegalContractRows,legalContractControlApi,legalContractProjectBack,legalProjectContractHref,legalProjectYearHref,readLegalContractFocus} from '../lib/project-control/legal-contract-focus.mjs';
const contract='00000000-0000-4000-8000-000000000101';
const other='00000000-0000-4000-8000-000000000102';
const project='00000000-0000-4000-8000-000000000201';
const read=query=>readLegalContractFocus(new URLSearchParams(query));
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('the exact contract route round-trips project and budget year',()=>{
 const href=legalProjectContractHref(contract,project,2029);
 const params=new URL(href,'https://motil.test').searchParams;
 const focus=readLegalContractFocus(params);
 assert.deepEqual(focus,{kind:'contract',contractId:contract,projectId:project,year:2029});
 assert.equal(legalContractControlApi(focus),'/api/legal/contract-control?contrato='+contract+'&proyecto='+project+'&anio=2029');
 assert.equal(legalContractProjectBack(focus),'/dashboard/legal?project='+project+'&year=2029#cartera-compartida');
 assert.equal(legalProjectYearHref(project,2029),legalContractProjectBack(focus));
 assert.equal(legalProjectContractHref('',project,2029),null);
});

test('invalid identities never fall through to all contracts',()=>{
 for(const query of ['contrato=', 'contrato=IO-25','proyecto='+project, 'contrato='+contract+'&contrato='+other,
  'contrato='+contract+'&anio=2029','contrato='+contract+'&proyecto='+project+'&anio=2099&anio=2029',
  'contrato='+contract+'&proyecto=foo','contrato='+contract+'&proyecto='+project+'&anio=2026']){
   assert.equal(read(query).kind,'invalid');
   assert.equal(legalContractControlApi(read(query)),null);
 }
 assert.equal(read('').kind,'portfolio');
 assert.equal(legalContractControlApi(read('')),'/api/legal/contract-control');
 assert.equal(read('contrato='+contract).kind,'contract');
});

test('a different contract with the same visible number is not accepted',()=>{
 const focus=read('contrato='+contract);
 const matching={id:contract,contract_number:'QA-01'},unrelated={id:other,contract_number:'QA-01'};
 for(const rows of [[],[unrelated],[matching,unrelated],[matching,matching]])assert.equal(exactLegalContractRows(rows,focus),null);
 assert.deepEqual(exactLegalContractRows([matching],focus),[matching]);
 assert.deepEqual(exactLegalContractRows([matching,unrelated],read('')),[matching,unrelated]);
});

test('Legal authorization precedes scoped queries; the exact pairing cannot use title or folio',()=>{
 const api=source('app/api/legal/contract-control/route.ts');
 assert.ok(api.indexOf('MODULE_KEYS.LEGAL_MODULO')<api.indexOf(".from('project_control_contract_links')"));
 assert.match(api,/from\('project_control_contract_links'\)[\s\S]*?eq\('organization_id',context\.organizationId\)[\s\S]*?eq\('project_id',focus\.projectId\)\.eq\('contract_id',focus\.contractId\)/);
 assert.match(api,/from\('contracts'\)[\s\S]*?eq\('organization_id', context\.organizationId\)[\s\S]*?query\.eq\('id',focus\.contractId\)/);
 assert.doesNotMatch(api,/export async function (POST|PATCH|PUT|DELETE)|\.ilike\(|\.insert\(|\.update\(/);
 assert.match(api,/Cache-Control':'private, no-store/);
});

test('the shared portfolio requests legal details only under Legal view and restores scope',()=>{
 const ui=source('components/project-control/shared-project-portfolio.tsx');
 assert.match(ui,/legalReview\?focusProject:null/);
 assert.match(ui,/legalReview&&data\.area==='legal'&&focusProject/);
 assert.match(ui,/legalProjectContractHref\(c\.id,focusProject,year\)/);
 assert.match(ui,/result\.focus===focusProject/);
 assert.match(ui,/legalBudgetYear\(params\.get\('year'\)\)/);
});
