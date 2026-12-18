import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONTRACT_WORKBOOK_SHA,projectWorkbookCases} from '../lib/project-control/canonical-workbook-review.mjs';
const profile={source_sha256:CONTRACT_WORKBOOK_SHA,mode:'canonical_source_under_review',publishable:false,review_cases:[
 {code:'RPR_F55',label:'RPR · OC 29503',sheet:'Montaje',reference:'A83:D83',finding:'Validar la retención del anticipo.',owners:['finance','engineering','legal'],raw:'no se comparte'},
 {code:'PETRA_IO06',label:'Petra',sheet:'Resumen',reference:'E31:G33',finding:'Verificar el subtotal.',owners:['legal','finance']},
 {code:'PMA_EP04',label:'PMA',sheet:'Resumen',reference:'E77',finding:'Verificar aprobación.',owners:['legal','engineering']},
]};
test('the canonical source is displayed as review-only with role-specific cases',()=>{
 assert.deepEqual(projectWorkbookCases(profile,'engineering').map(r=>r.code),['RPR_F55','PMA_EP04']);
 assert.deepEqual(projectWorkbookCases(profile,'legal').map(r=>r.code),['RPR_F55','PETRA_IO06','PMA_EP04']);
 assert.deepEqual(projectWorkbookCases(profile,'finance').map(r=>r.code),['RPR_F55','PETRA_IO06']);
 assert.equal(projectWorkbookCases(profile,'procurement'),null);
 assert.equal(projectWorkbookCases({...profile,publishable:true},'finance'),null);
 assert.equal(projectWorkbookCases({...profile,source_sha256:'alternate'},'legal'),null);
});
test('raw payload never escapes and Legal and Finance get separate links',()=>{
 const legal=projectWorkbookCases(profile,'legal')[0];
 assert.equal(legal.href,'/dashboard/legal/casos/rpr-f55');
 assert.equal(projectWorkbookCases(profile,'engineering')[0].href,null);
 assert.equal('raw' in legal,false);
 assert.equal(projectWorkbookCases(profile,'finance')[0].href,'/dashboard/finanzas/compras?facturaId=49312#consulta-laudus');
});
test('route inspects exact workbook and area, checks coverage and never writes',()=>{
 const route=readFileSync('app/api/project-control/canonical-workbook-review/route.ts','utf8');
 assert.match(route,/rpc\('project_control_portfolio_v1'/);
 assert.match(route,/\.eq\('organization_id',org\)\.eq\('source_file_sha256',CONTRACT_WORKBOOK_SHA\)/);
 assert.match(route,/rows\.count!==source.data.row_count/);
 assert.match(route,/sheets\.count!==manifest.data.sheet_count/);
 assert.doesNotMatch(route,/\.(insert|update|delete|upsert)\(|export async function (POST|PATCH|PUT|DELETE)/);
});
