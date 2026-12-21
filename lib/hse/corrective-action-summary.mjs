export function validActionDay(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const t=Date.parse(value);
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===value?value:null;
}
export function effectiveActionDay(at=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at);
 const components=Object.fromEntries(parts.map(({type,value})=>[type,value]));
 return [components.year,components.month,components.day].join('-');
}
export const isRecordedClosure = row => row.status==='completed'||row.status==='verified';
export function isActionOverdue(row,day){
 const due=validActionDay(row.scheduled_completion_date);
 return (row.status==='planned'||row.status==='in_progress')&&due!==null&&validActionDay(day)!==null&&due<day;
}
export function summarizeCorrectiveRows(rows,day){
 const closed=rows.filter(isRecordedClosure);
 const eligible=rows.filter(row=>['planned','in_progress','completed','verified'].includes(row.status));
 return {
  inProgress:rows.filter(row=>row.status==='in_progress').length,
  closed:closed.length,
  closedWithoutDate:closed.filter(row=>!validActionDay(row.actual_completion_date)).length,
  overdue:rows.filter(row=>isActionOverdue(row,day)).length,
  recordedClosureRate:eligible.length?Math.round(closed.length/eligible.length*100):null,
 };
}
