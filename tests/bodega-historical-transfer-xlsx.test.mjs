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
