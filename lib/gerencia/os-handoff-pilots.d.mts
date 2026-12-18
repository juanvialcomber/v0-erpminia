import type {HandoffCase} from './os-handoff-view.mjs';
export const HANDOFF_PILOT_ORG:string;
export function projectHandoffPilots(access:{organizationId:string;matrix:Record<string,string>;cargo:string|null;admin:boolean;manager:boolean}):HandoffCase[];
