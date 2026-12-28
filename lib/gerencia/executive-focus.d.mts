import type {TripPlan,DispatchSignals,EquipmentReport} from './executive-source-signals.mjs';
import type {PlantReviewMessage,PlantReviewAttachment} from '../production/plant-report-review.mjs';
export type ReportState='in_progress'|'clean_low'|'low'|'clean'|'reported_control'|'unknown';
export interface EnvironmentalItem {key:string;label:string;state:ReportState;reportedAt:string|null;stale:boolean}
export interface EnvironmentalWatch {status:'available';truncated:boolean;items:EnvironmentalItem[]}
export interface GradeDay {date:string|null;shifts:{shift:string;headGradePct:number;balanceIncomplete:boolean}[];ambiguous:boolean;stale:boolean}
export interface GradeSnapshot extends GradeDay {previousComplete:GradeDay|null}
export interface LawReport {receivedAt:string;backupStored:boolean;reviewReady:boolean}
export type ReportedGradeDay={date:string;shifts:Array<{shift:'A'|'B';state:'reported'|'conflict'|'missing';headGradePct:number|null;balanceIncomplete:boolean}>};
export type ReportedGrades={latest:ReportedGradeDay|null;previousComplete:ReportedGradeDay|null;publicationAllowed:false};
export type SourceState='unavailable'|'not_enabled';
export type UnavailableSource={status:'unavailable'}|{status:'not_enabled'};
export interface ManagementFocus {operations?:{status:'available';minePlans:TripPlan[]|null;dispatch:DispatchSignals|null;equipment:EquipmentReport[]|null}|UnavailableSource;environment:EnvironmentalWatch|UnavailableSource;metallurgy:{status:'available';grade:GradeSnapshot|null;report:LawReport|null;reportedGrades?:ReportedGrades|null;reportSource:'available'|'unavailable'}|UnavailableSource;budget:{status:'available'|SourceState};generatedAt:string}
export function environmentalWatch(messages:Array<{body?:string|null;occurred_at:string}>,now?:number,truncated?:boolean):EnvironmentalWatch;
export function latestGrade(rows:Array<{plant_validation_status:string;metallurgy_state:string;operation_date:string;shift_code:string;head_grade:number|string|null}>,now?:number):GradeSnapshot;
export function latestLawReport(messages:Array<{id:number|string;body?:string|null;occurred_at:string;message_type:string}>,attachments:Array<{message_id:number|string;download_status:string;scan_status:string}>,now?:number):LawReport|null;

export function recentLawMessages<T extends {id:number|string;body?:string|null;occurred_at:string;message_type:string}>(messages:T[],now?:number):T[];
export function latestReportedGrades(messages:(PlantReviewMessage & {body?:string|null;message_type:string})[],attachments:PlantReviewAttachment[],organizationId:string,groupIds:string[],now?:number):ReportedGrades;
