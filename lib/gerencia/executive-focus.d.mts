export type ReportState='in_progress'|'clean_low'|'low'|'clean'|'reported_control'|'unknown';
export interface EnvironmentalItem {key:string;label:string;state:ReportState;reportedAt:string|null;stale:boolean}
export interface EnvironmentalWatch {status:'available';truncated:boolean;items:EnvironmentalItem[]}
export interface GradeSnapshot {date:string|null;shifts:{shift:string;headGradePct:number}[];ambiguous:boolean;stale:boolean}
export interface LawReport {receivedAt:string;backupStored:boolean;reviewReady:boolean}
export type SourceState='unavailable'|'not_enabled';
export type UnavailableSource={status:'unavailable'}|{status:'not_enabled'};
export interface ManagementFocus {environment:EnvironmentalWatch|UnavailableSource;metallurgy:{status:'available';grade:GradeSnapshot|null;report:LawReport|null;reportSource:'available'|'unavailable'}|UnavailableSource;budget:{status:'available'|SourceState};generatedAt:string}
export function environmentalWatch(messages:Array<{body?:string|null;occurred_at:string}>,now?:number,truncated?:boolean):EnvironmentalWatch;
export function latestGrade(rows:Array<{plant_validation_status:string;metallurgy_state:string;operation_date:string;shift_code:string;head_grade:number|string|null}>,now?:number):GradeSnapshot;
export function latestLawReport(messages:Array<{id:number|string;body?:string|null;occurred_at:string;message_type:string}>,attachments:Array<{message_id:number|string;download_status:string;scan_status:string}>,now?:number):LawReport|null;
