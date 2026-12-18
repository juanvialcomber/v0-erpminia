export const FINANCE_NATIVE_ACTION_PROMPT:string;
export const FINANCE_NATIVE_ACTIONS_HREF:string;
export function isFinanceNativeActionsQuestion(value:unknown):boolean;
export function financeNativeActionLink(value:{source?:unknown;href?:unknown}|null|undefined):{source:string;href:string;label:string}|null;
export function financeNativeActionsAnswer():string;
