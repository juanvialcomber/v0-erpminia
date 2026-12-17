export type MineProgramSource={file:string;sha256:string;periodStart:string|null;periodEnd:string|null};
export type MineProgram={code:string;periodStart:string;periodEnd:string;monthlyMineTons:number|null;approvedBy:string|null;sourceReference:string|null;source:MineProgramSource|null};
export type MineProgramState='no_closure'|'unavailable'|'missing'|'conflict'|'period'|'received'|'line_missing'|'source_missing'|'approved_monthly';
export function assessMineProgramEvidence(day:string|null,documented:{state:string;code:string|null;start:string|null;end:string|null}|null|undefined,minePlan:MineProgram|null|undefined):MineProgramState;
