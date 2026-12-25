import * as XLSX from 'xlsx';
import {Buffer} from 'node:buffer';
import {profileTransferFormat} from './historical-transfer-format.mjs';
import {parseTransferSheets,MAX_COLUMNS,MAX_SHEET_ROWS,MAX_SHEETS} from './historical-transfer-review.mjs';
export function readHistoricalTransferSheets(input){
 const bytes=Buffer.isBuffer(input)?input:Buffer.from(input);
 // Bound compressed-file expansion before parsing. XLSX's ZIP central directory exposes entry sizes.
 if(bytes.length<22||bytes.readUInt32LE(0)!==0x04034b50)throw new Error('invalid_xlsx_zip');
 let eocd=-1;for(let pos=bytes.length-22;pos>=Math.max(0,bytes.length-65557);pos--){if(bytes.readUInt32LE(pos)===0x06054b50&&pos+22+bytes.readUInt16LE(pos+20)===bytes.length){eocd=pos;break;}}
 if(eocd<0||bytes.readUInt16LE(eocd+4)!==0||bytes.readUInt16LE(eocd+6)!==0)throw new Error('unsupported_zip');
 const entries=bytes.readUInt16LE(eocd+10),centralSize=bytes.readUInt32LE(eocd+12),centralOffset=bytes.readUInt32LE(eocd+16);
 if(entries===0||entries>2000||centralOffset+centralSize>eocd)throw new Error('zip_limits_exceeded');
 let pos=centralOffset,expanded=0;
 for(let i=0;i<entries;i++){if(pos+46>centralOffset+centralSize||bytes.readUInt32LE(pos)!==0x02014b50)throw new Error('invalid_zip_directory');expanded+=bytes.readUInt32LE(pos+24);if(expanded>96*1024*1024)throw new Error('zip_expansion_limit');pos+=46+bytes.readUInt16LE(pos+28)+bytes.readUInt16LE(pos+30)+bytes.readUInt16LE(pos+32);}
 if(pos!==centralOffset+centralSize)throw new Error('invalid_zip_directory');
 const book=XLSX.read(bytes,{type:'buffer',cellFormula:true,cellDates:false,cellStyles:true,sheetRows:MAX_SHEET_ROWS+1});
 const sheets=book.SheetNames.slice(0,MAX_SHEETS).map((name,index)=>{
  const ws=book.Sheets[name];const full=ws['!fullref']||ws['!ref'];const ref=full?XLSX.utils.decode_range(full):null;
  const matrix=[];
  if(ref){for(let row=0;row<=Math.min(ref.e.r,MAX_SHEET_ROWS-1);row++){const cells=[];for(let col=0;col<=Math.min(ref.e.c,MAX_COLUMNS-1);col++){const cell=ws[XLSX.utils.encode_cell({r:row,c:col})];cells.push(cell?{v:cell.v,f:cell.f}:null);}matrix.push(cells);}}
  return {name,matrix,usedRows:ref?ref.e.r+1:0,usedColumns:ref?ref.e.c+1:0,truncated:Boolean(ref&&(ref.e.r>=MAX_SHEET_ROWS||ref.e.c>=MAX_COLUMNS)),hidden:Boolean(book.Workbook?.Sheets?.[index]?.Hidden),hiddenRows:(ws['!rows']??[]).flatMap((r,i)=>r?.hidden?[i]:[]),hiddenColumns:(ws['!cols']??[]).flatMap((c,i)=>c?.hidden?[i]:[])};
 });
 return {sheets,sheetCount:book.SheetNames.length};
}
export function parseHistoricalTransferXlsx(input,filename){
 const {sheets,sheetCount}=readHistoricalTransferSheets(input);
 const parsed=parseTransferSheets(sheets,filename);
 if(sheetCount>MAX_SHEETS){parsed.warnings.push('sheet_limit_exceeded');parsed.sheetCount=sheetCount;}
 return {...parsed,formatProfile:{...profileTransferFormat(sheets),sheetLimitExceeded:sheetCount>MAX_SHEETS}};
}
