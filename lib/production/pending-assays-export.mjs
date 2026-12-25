import {isCalendarDate} from './stock-reconciliation.mjs';

/** @typedef {{plantShiftId:string,operationDate:string,shiftCode:string|null,state:string,sourceFile:string|null,sourceRow:number|null}} PendingAssay */
/** @typedef {{period:null|{periodStart:string,dataThrough:string},pending:PendingAssay[]}} PendingAssayData */

// The table's existing payload is the only population. Never fetch or infer rows.
/** @param {{data:PendingAssayData|undefined,view:string,isLoading:boolean,error:unknown}} input */
export function canExportPendingAssays({data,view,isLoading,error}){
  return view==='process'&&!isLoading&&!error&&!!data?.period&&
    isCalendarDate(data.period.periodStart)&&isCalendarDate(data.period.dataThrough)&&
    data.period.periodStart<=data.period.dataThrough&&
    Array.isArray(data.pending)&&data.pending.length>0;
}

const csvCell=value=>{
  if(typeof value==='number')return Number.isSafeInteger(value)&&value>=0?String(value):'""';
  const raw=String(value??'');
  // Protect formula-like strings even after leading whitespace, control chars or BOM.
  const safe=/^[\s\u0000-\u001f\u007f\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(raw)?"'"+raw:raw;
  return '"'+safe.replaceAll('"','""')+'"';
};

/** @param {{data:PendingAssayData|undefined,view:string,isLoading:boolean,error:unknown}} input */
export function pendingAssaysExport(input){
  if(!canExportPendingAssays(input)||!input.data?.period)return null;
  const {period,pending}=input.data;
  const rows=[['Período desde','Corte de datos','Fecha de operación','Turno','Estado','Archivo fuente','Fila fuente','ID turno']];
  for(const row of pending){
    rows.push([period.periodStart,period.dataThrough,row.operationDate,row.shiftCode,row.state,row.sourceFile,row.sourceRow,row.plantShiftId]);
  }
  return {filename:`ensayos-pendientes-${period.periodStart}-al-${period.dataThrough}.csv`,csv:'\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n'};
}
