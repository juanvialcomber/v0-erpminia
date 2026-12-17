import type {RecurrencePeriod} from './gantt-recurring-exceptions.mjs';
export type FollowupRecommendation={
  code:string;module:string;label:string;active:number;dates:string[];priorDates:string[];action:string;confirm:string;
};
export type FollowupReport={
  from:string;to:string;trackedDays:number;excludedCommitments:number;recommendations:FollowupRecommendation[];
};
export function buildFollowupRecommendations(periods:RecurrencePeriod[]):FollowupReport|null;
