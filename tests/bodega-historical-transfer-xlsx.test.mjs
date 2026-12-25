import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {parseHistoricalTransferXlsx} from '../lib/bodega/historical-transfer-xlsx.mjs';
test('real generated XLSX gives original row provenance and does not trust cached formula or hidden source',()=>{
 const book=XLSX.utils.book_new();
 const sheet=XLSX.utils.aoa_to_sheet([['Traslado'],['Código','Cantidad','Origen','Destino','Unidad','Fecha','Folio'],['CORREA0113',3,'001','002','Unidad','25/12/2026','A'],['CORREA0113',5,'001','002','Unidad','25/12/2026','B']]);
 sheet.B4={t:'n',f:'B3+2',v:5};
 sheet['!rows']=[{},{},{},{hidden:true}];
 XLSX.utils.book_append_sheet(book,sheet,'Origen');
 const bytes=Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true}));
 const result=parseHistoricalTransferXlsx(bytes,'archivo.xlsx');
 assert.equal(result.sheetCount,1);assert.equal(result.rows[0].row,3);assert.equal(result.rows[0].quantity,3);assert.equal(result.rows[1].quantity,null);
 assert.ok(result.rows[1].reasons.includes('quantity_formula'));
 assert.ok(result.rows[1].reasons.includes('hidden_source'));
});
test('invalid or unsupported ZIP never reaches spreadsheet library',()=>{
 assert.throws(()=>parseHistoricalTransferXlsx(Buffer.from('not a ZIP'),'x.xlsx'),/invalid_xlsx_zip/);
});

test('real generated multi-sheet XLSX records only structural labels, not row values',()=>{
 const book=XLSX.utils.book_new();
 const sheet=XLSX.utils.aoa_to_sheet([
  ['PRIVATE USER'],['Código SBS','Descripción del producto','Cantidad solicitada','Cantidad despachada'],
  ['PRIVATE-SKU','PRIVATE description',5,3]
 ]);
 XLSX.utils.book_append_sheet(book,sheet,'Check');
 for(let i=0;i<20;i++)XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['PRIVATE CONTENT']]),'Extra'+i);
 const bytes=Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true}));
 const result=parseHistoricalTransferXlsx(bytes,'example.xlsx');
 assert.equal(result.sheetCount,21);
 assert.equal(result.formatProfile.sheetLimitExceeded,true);
 assert.equal(result.formatProfile.sheets[0].role,'check');
 assert.equal(result.formatProfile.sheets[0].candidates[0].row,2);
 assert.equal(result.formatProfile.sheets[0].candidates[0].labelCount,4);
 assert.doesNotMatch(JSON.stringify(result.formatProfile),/PRIVATE/);
 assert.equal(result.rows.length,0);
});
test('same original XLSX retains V1 results and independent V2 evidence with source identity',async()=>{
 const {parseHistoricalTransferXlsxV2}=await import('../lib/bodega/historical-transfer-xlsx-v2.mjs');
 const {createHash}=await import('node:crypto');
 const book=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Producto','Cantidad','Descripción'],['SKU001',3,'P']]),'Entregar');
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Producto','Descripción','Cantidad'],['SKU001','P',3]]),'Check');
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Producto','Descripción','Cantidad'],['SKU001','P',3]]),'Label');
 const bytes=Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true}));
 const before=parseHistoricalTransferXlsx(bytes,'example.xlsx');
 const v2=parseHistoricalTransferXlsxV2(bytes,'example.xlsx',[{id:'p1',normalized_sku:'SKU001',unit:'Unidad'}],[]);
 const after=parseHistoricalTransferXlsx(bytes,'example.xlsx');
 assert.deepEqual(before,after);
 assert.equal(before.rows.length,0);
 assert.equal(v2.sourceSha256,createHash('sha256').update(bytes).digest('hex'));
 assert.equal(v2.observationCount,2);
 assert.equal(v2.reviewGroupCount,1);
 assert.equal(v2.groups[0].approvedQuantity,null);
 assert.equal(v2.movementCount,0);
});
