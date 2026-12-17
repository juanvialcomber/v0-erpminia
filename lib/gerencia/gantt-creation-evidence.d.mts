export type GanttCreationEvidence = {version:1; code:string; day:string; capturedAt:string; total:number; ids:string[]};
export const GANTT_EVIDENCE_LIMIT: 50;
export function readGanttCreationEvidence(reference:unknown,value:unknown):GanttCreationEvidence|null;
export function makeGanttCreationEvidence(reference:unknown,capturedAt:unknown,total:unknown,rows:unknown):GanttCreationEvidence|null;
export function isGanttCreationEvidenceColumnMissing(error: {code?:string;message?:string}|null|undefined):boolean;
