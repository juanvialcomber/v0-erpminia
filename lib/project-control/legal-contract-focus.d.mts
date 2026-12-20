export type LegalContractFocus={kind:'invalid'}|{kind:'portfolio'}|
  {kind:'contract';contractId:string;projectId:string|null;year:number|null};
export const LEGAL_CONTRACT_CONTROL_PATH:string;
export const LEGAL_CONTRACT_CONTROL_API:string;
export function legalBudgetYear(value:unknown):number|null;
export function readLegalContractFocus(params:URLSearchParams):LegalContractFocus;
export function legalProjectContractHref(contract:unknown,project:unknown,budgetYear:unknown):string|null;
export function legalContractControlApi(focus:LegalContractFocus):string|null;
export function legalContractProjectBack(focus:LegalContractFocus):string|null;
export function exactLegalContractRows<T extends {id:string}>(rows:T[],focus:LegalContractFocus):T[]|null;
export function legalProjectYearHref(project:unknown,value:unknown):string|null;
