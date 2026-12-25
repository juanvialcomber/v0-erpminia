import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTransferEvidenceV2,crossDocumentGuideReview} from '../lib/bodega/historical-transfer-review-v2.mjs';
const catalog=[{id:'p1',normalized_sku:'SKU001',unit:'Unidad'},{id:'p2',normalized_sku:'SKU002',unit:'Unidad'}];
const warehouses=[{id:'w1',code:'001',name:'Santiago'},{id:'w2',code:'002',name:'Central'}];
const sheet=(name,rows,extra={})=>({name,matrix:rows.map(row=>row.map(v=>v&&typeof v==='object'?v:{v})),...extra});
const run=sheets=>parseTransferEvidenceV2(sheets,'example-JDM.xlsx',catalog,warehouses);
test('observed Check and Entregar layouts become grouped evidence; label, SBS and purchases are reference-only',()=>{
 const result=run([
  sheet('Entregar',[['Producto','Cantidad','Descripción'],['SKU001',4,'Material']]),
  sheet('Check',[['Producto','Auxiliar','Descripción','Cantidad'],['SKU001',null,'Material',4]]),
  sheet('Label',[['Producto','Descripción','Cantidad'],['SKU001','Material',4]]),
  sheet('SBS',[['Código','Producto'],['SKU001','Material']],{truncated:true}),
  sheet('Compras',[['Producto','Descripción','Cantidad',null,'Número','Fecha',null,null,null,null,null,'Bodega'],['SKU001','Material',90]]),
 ]);
 assert.equal(result.observationCount,2);
 assert.equal(result.reviewGroupCount,1);
 assert.equal(result.canonicalProductGroupCount,1);
 assert.equal(result.possibleDuplicateGroupCount,1);
 assert.deepEqual(result.groups[0].observedQuantities,[4]);
 assert.equal(result.groups[0].approvedQuantity,null);
 assert.ok(result.groups[0].reasons.includes('possible_cross_sheet_duplicate'));
 assert.equal(result.groups[0].observations[0].sourceIdentityLabel,'producto');
 assert.equal(result.groups[0].observations[0].sourceQuantityColumn,2);
 assert.equal(result.groups[0].observations[1].sourceQuantityColumn,4);
 assert.equal(result.movementCount,0);
 assert.equal(result.stockChanged,false);
 assert.deepEqual(result.sheetDecisions.map(s=>s.kind),['dispatch_list','verification_list','label_reference','catalog_reference','purchase_or_guide_history_reference']);
});
test('unknown product labels and duplicate catalog identities never become canonical SKU matches',()=>{
 const s=sheet('Entregar',[['Producto','Cantidad','Descripción'],['NOT A SKU',3,'description'],['SKU001',1,'description']]);
 const result=parseTransferEvidenceV2([s],'file.xlsx',[...catalog,{id:'duplicate',normalized_sku:'SKU001',unit:'Unidad'}],warehouses);
 assert.equal(result.canonicalProductGroupCount,0);
 for(const group of result.groups){
  assert.equal(group.canonicalProductId,null);
  assert.equal(group.observations[0].sku,null);
  assert.ok(group.reasons.includes('product_label_not_verified_as_sku'));
 }
});
test('guide-like purchase register is reference-only; guide list plus repeated lines is not summed',()=>{
 const result=run([
  sheet('GD Traslado',[['Producto','Descripción','Cantidad',null,'Número','Fecha',null,null,null,null,null,'Bodega'],['SKU001','P',99]]),
  sheet('GD Traslado',[['Producto','Descripción','Cantidad','Origen','Destino','Unidad','Fecha','Folio'],['SKU001','P',3,'001','002','Unidad','2026-12-25','F1'],['SKU001','P',3,'001','002','Unidad','2026-12-25','F2']]),
  sheet('Check',[['Producto','Descripción','Cantidad'],['SKU001','P',5]]),
 ]);
 assert.equal(result.sheetDecisions[0].kind,'purchase_or_guide_history_reference');
 assert.equal(result.observationCount,3);
 assert.equal(result.reviewGroupCount,1);
 assert.deepEqual(result.groups[0].observedQuantities,[3,5]);
 assert.equal(result.groups[0].approvedQuantity,null);
 assert.ok(result.groups[0].reasons.includes('possible_repeated_lines'));
 assert.ok(result.groups[0].reasons.includes('quantity_conflict'));
 assert.deepEqual(result.groups[0].observations.slice(0,2).map(o=>o.reference),['F1','F2']);
});
test('ambiguous columns, hidden headers and unknown sheet role do not generate operative evidence',()=>{
 const result=run([
  sheet('Check',[['Producto','Descripción','Cantidad','Cantidad enviada'],['SKU001','P',3,8]]),
  sheet('Check',[['Producto','Descripción','Cantidad'],['SKU001','P',4]],{hiddenColumns:[2]}),
  sheet('unknown',[['SKU','Descripción','Qty'],['SKU001','P',3]]),
  sheet('Entregar',[['Producto','Cantidad','Descripción'],['SKU002',{v:4,f:'A1'},'P']]),
 ]);
 assert.equal(result.sheetDecisions[0].kind,'review_only');
 assert.equal(result.sheetDecisions[1].reason,'hidden_header_column');
 assert.equal(result.sheetDecisions[2].kind,'unverified_list');
 assert.equal(result.groups[0].observations[0].originWarehouseCode,null);
 assert.ok(result.groups[0].reasons.includes('unverified_sheet_role'));
 assert.equal(result.groups[1].observations[0].quantity,null);
 assert.ok(result.groups[1].reasons.includes('quantity_formula'));
 assert.equal(result.movementCount,0);
});
test('hidden or formula identity never becomes a canonical product group',()=>{
 const result=run([
  sheet('Entregar',[['Producto','Cantidad','Descripción'],[{v:'SKU001',f:'A1'},4,'P']]),
  sheet('Check',[['Producto','Descripción','Cantidad'],['SKU002','P',5]],{hiddenRows:[1]}),
 ]);
 assert.equal(result.observationCount,2);
 assert.equal(result.canonicalProductGroupCount,0);
 for(const group of result.groups){
  assert.equal(group.canonicalProductId,null);
  assert.ok(group.reasons.includes('sku_source_not_verified'));
 }
});

test('cross-document matching flags only complete literal guide evidence, never counts it as a movement',()=>{
 const a=run([sheet('GD Traslado',[['Producto','Descripción','Cantidad','Origen','Destino','Unidad','Fecha','Folio'],['SKU001','P',3,'001','002','Unidad','2026-12-25','F1']])]);
 const b=run([sheet('GD Traslado',[['Producto','Descripción','Cantidad','Origen','Destino','Unidad','Fecha','Folio'],['SKU001','P',3,'001','002','Unidad','2026-12-25','F1']])]);
 const c=run([sheet('Entregar',[['Producto','Cantidad','Descripción'],['SKU001',3,'P']])]);
 const receipts=[{...a,sourceSha256:'a'.repeat(64)},{...b,sourceSha256:'b'.repeat(64)},{...c,sourceSha256:'c'.repeat(64)}];
 const compared=crossDocumentGuideReview(receipts);
 assert.equal(compared.documentCount,3);
 assert.equal(compared.possibleCrossDocumentDuplicateGroups.length,1);
 assert.equal(compared.possibleCrossDocumentDuplicateGroups[0].length,2);
 assert.equal(compared.approvedTransferCount,0);
 assert.throws(()=>crossDocumentGuideReview([...receipts,receipts[0]]),/receipt_identity_invalid/);
});

test('new verified Check layout uses literal Codigo as SKU and Producto as description',()=>{
 const result=run([sheet('Check',[['Código',null,'Producto','Qty',null,'Destino'],['SKU001',null,'product description',3,null,'002']])]);
 assert.equal(result.observationCount,1);
 assert.equal(result.groups[0].canonicalProductId,'p1');
 const row=result.groups[0].observations[0];
 assert.equal(row.sourceIdentityLabel,'codigo');
 assert.equal(row.description,'product description');
 assert.equal(row.destinationWarehouseCode,'002');
 assert.equal(row.originWarehouseCode,null);
 assert.equal(result.groups[0].approvedQuantity,null);
});
