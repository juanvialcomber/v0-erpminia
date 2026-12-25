type Row = { status:unknown; scheduled_completion_date?:unknown; actual_completion_date?:unknown };
export function validActionDay(value:unknown):string|null;
export function effectiveActionDay(at?:Date):string;
export function isRecordedClosure(row:Row):boolean;
export function isActionOverdue(row:Row,day:string):boolean;
export function summarizeCorrectiveRows(rows:readonly Row[],day:string):{inProgress:number;closed:number;closedWithoutDate:number;overdue:number;recordedClosureRate:number|null};
