import type {ManagementFocus} from './executive-focus.mjs';
export type ExecutiveAction={id:string;tone:'urgent'|'review';title:string;detail:string;cta:string;href:string;report:string|null;area:string;impact:string};
export function equipmentReportAnchor(mine:string):string|null;
export function executiveActions(focus:ManagementFocus):ExecutiveAction[];
export function executiveActionGroups(actions:ExecutiveAction[]):{area:string;total:number;urgent:number}[];
export function executiveSourceGaps(focus:ManagementFocus):string[];
export function executiveTripPlanSummary(plans:unknown):{named:{mine:string;trips:number}[];unattributed:number}|null;
