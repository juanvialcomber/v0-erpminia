export type GanttExceptionOrigin={code:string;module:string;label:string;day:string};
export type GanttSourceComparison='unverified'|'different_day'|'same_count'|'changed_count';
export function readGanttExceptionOrigin(reference:unknown):GanttExceptionOrigin|null;
export function compareGanttSourceRead(recordedDay:string|null|undefined,expected:number|undefined,live:{day:string;total:number}):GanttSourceComparison;
