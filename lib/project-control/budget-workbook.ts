import { validateWorkbookZip } from './budget-workbook-zip';
import { previewBudgetRows, type BudgetPreview } from './daniel-budget-preview';

type Center = { id: string; cost_center_code: string; name: string };
type Worksheet = Record<string, unknown> & { '!ref'?: string };
type Xlsx = {
  read(bytes: Uint8Array, options: Record<string, unknown>): { SheetNames: string[]; Sheets: Record<string, Worksheet> };
  utils: {
    decode_range(ref: string): { s: { r: number; c: number }; e: { r: number; c: number } };
    sheet_to_json<T>(sheet: Worksheet, options: Record<string, unknown>): T[];
  };
};

export function previewWorkbook(xlsx: Xlsx, bytes: Uint8Array, year: number, centers: Center[]): BudgetPreview {
  validateWorkbookZip(bytes);
  const book=xlsx.read(bytes,{type:'array',cellFormula:true,cellHTML:false,cellText:false,cellDates:false});
  const sheet=book.Sheets.Presupuesto;
  if (!book.SheetNames.includes('Presupuesto') || !sheet?.['!ref']) throw new Error('Se requiere la hoja normalizada “Presupuesto”.');
  const range=xlsx.utils.decode_range(sheet['!ref']);
  if (range.s.r!==0 || range.s.c!==0 || range.e.r>500 || range.e.c!==3) throw new Error('La hoja debe ocupar A1:D501 como máximo.');
  const formulaCells=Object.entries(sheet).filter(([key,value])=>!key.startsWith('!') && value && typeof value==='object' && ('f' in value || 'F' in value)).map(([key])=>key);
  const rows=xlsx.utils.sheet_to_json<unknown[]>(sheet,{header:1,raw:true,defval:null,blankrows:true});
  return previewBudgetRows(rows,year,centers,formulaCells);
}
