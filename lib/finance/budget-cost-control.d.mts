import type {DanielMaster} from './daniel-master';
export type BudgetEvidenceCell={address:string;value:string;formula:string|null;error:boolean;rawNumber?:number|null};
export type BudgetEvidenceBook={sheets:Array<{name:string;cells:BudgetEvidenceCell[]}>};
export type BudgetCostValue={amount:number;kind:'input'|'formula';address:string};
export type BudgetCostReport={period:string;monthState:'future'|'open'|'elapsed';layout:'matched'|'unverified';completeBudget:number;completeActual:number;comparable:number;rows:Array<{key:string;label:string;budget:BudgetCostValue|null;actual:BudgetCostValue|null;gap:number|null;percent:number|null}>};
export const budgetCostMonths: {label:string;value:number}[];
export function budgetCostControl(book:BudgetEvidenceBook,month:number,today:string):BudgetCostReport|null;
export function historicalDepartmentCosts(master:DanielMaster):{source:string;period:string;rows:Array<{code:string;label:string;value:number|null;id:string|null}>;total:number|null;reconciled:boolean}|null;
