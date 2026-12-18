export type ContractTiming = 'overdue'|'due_soon'|'later'|'unset';
export type ContractDeadlineCase = {
  id:string; source_type:string; source_module:string; source_id:string; organization_id:string;
  title:string; due_at:string|null; status:string; legal_owner:string|null; operational_owner:string|null; metadata?:unknown;
};
export type ContractDeadlineSource = {id:string;organization_id:string;title:string|null;contract_number:string|null;contractor_name:string|null};
export type ContractDeadlineRow = {id:string;title:string;due:string|null;timing:ContractTiming;kind:string;owner:string|null;status:string};
export type ContractDeadlineResult = {source:'motil_contract_cases';total:number;stages:Record<ContractTiming,number>;asOf:string;generatedAt:string;rows:ContractDeadlineRow[]};
export const LEGAL_MANAGEMENT_HREF:string;
export const contractDeadlineLabels:Readonly<Record<ContractTiming,string>>;
export function projectContractDeadlines(
  caseResult:{data:ContractDeadlineCase[]|null;error:unknown;count:number|null},
  sourceResult:{data:ContractDeadlineSource[]|null;error:unknown},now:Date
):ContractDeadlineResult|null;
