import type { DailyReportSummary } from './daily-report-summary';
import type { RecoveryHistory } from './recovery-followup.mjs';
export type DailyRecoveryFocusEntry={
 assetId:string;name:string;mine:string|null;orderCount:number|null;orderNumbers:string[];
 kind:'conflict'|'unknown'|'no_order'|'materials'|'supply'|'progress';
 label:string;owner:string;nextAction:string;orderId:string|null;
 activityReviewOrders:number|null;reservationOrders:number|null;overduePurchases:number|null;observedSince:string|null;reportedDays:number|null;
};
export type DailyRecoveryFocus={
 date:string;state:'available'|'unavailable'|'no_reports';reported:number|null;withoutOrder:number|null;
 materialsReview:number|null;supplyReview:number|null;unresolved:number|null;entries:DailyRecoveryFocusEntry[];history:RecoveryHistory|null;
};
export function projectDailyRecoveryFocus(day:string,summary:DailyReportSummary|null|undefined):DailyRecoveryFocus;
