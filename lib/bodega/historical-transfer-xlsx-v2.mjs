import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {readHistoricalTransferSheets} from './historical-transfer-xlsx.mjs';
import {parseTransferEvidenceV2} from './historical-transfer-review-v2.mjs';
export function parseHistoricalTransferXlsxV2(input,filename,catalog,warehouses){
 const bytes=Buffer.isBuffer(input)?input:Buffer.from(input);
 if(bytes.length>8*1024*1024)throw new Error('source_file_size_limit');
 const {sheets,sheetCount}=readHistoricalTransferSheets(bytes);
 const parsed=parseTransferEvidenceV2(sheets,filename,catalog,warehouses);
 return {...parsed,sourceSha256:createHash('sha256').update(bytes).digest('hex'),sheetCount,
  warnings:[...new Set([...parsed.warnings,...(sheetCount>sheets.length?['sheet_limit_exceeded']:[])])]};
}
