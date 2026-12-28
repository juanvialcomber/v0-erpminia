import type {ManagementFocus} from './executive-focus.mjs';
export type ExecutiveAction={id:string;tone:'urgent'|'review';title:string;detail:string;cta:string;href:string;report:string|null};
export function equipmentReportAnchor(mine:string):string|null;
export function executiveActions(focus:ManagementFocus):ExecutiveAction[];
