export const HANDOFF_PATH:string;
export type HandoffKey='com02'|'servicio';
export type HandoffStage={area:string;title:string;proof:string;link:{href:string;label:string}|null};
export type HandoffCase={key:HandoffKey;title:string;chain:string;nextOwner:string;nextAction:string;state:string;closeProof:string;canCompare:boolean;stages:HandoffStage[]};
export function handoffPilotKey(values:unknown):HandoffKey|null;
export function handoffBrief(caseFile:HandoffCase):string;
