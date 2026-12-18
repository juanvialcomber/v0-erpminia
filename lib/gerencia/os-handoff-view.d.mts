export const HANDOFF_PATH:string;
export type HandoffKey='com02'|'servicio';
export type HandoffStage={area:string;title:string;proof:string;link:{href:string;label:string}|null};
export type HandoffCase={key:HandoffKey;title:string;chain:string;nextOwner:string;nextAction:string;state:string;closeProof:string;canCompare:boolean;stages:HandoffStage[]};
export function handoffPilotKey(values:unknown):HandoffKey|null;
export type HandoffNextStep={owner:string;action:string;status:string;label:string};
export function handoffNextStep(caseFile:HandoffCase,result?:{data?:{available:boolean;record:{recordedAt:string}|null};error?:unknown;isValidating?:boolean}):HandoffNextStep;
export function handoffBrief(caseFile:HandoffCase,step?:HandoffNextStep):string;
