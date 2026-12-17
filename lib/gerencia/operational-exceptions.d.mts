import type {ReviewEvidence} from './operational-review-evidence';
import type {ModuleKey} from '@/lib/api/module-access';
export type ExceptionRule=[string,string,string,'high'|'medium',ModuleKey|null];
export type OperationalException={code:string;key:string;label:string;priority:'high'|'medium';module:ModuleKey|null;value:number;name:string;href:string;note:string};
export const exceptionRules:ExceptionRule[];
export function detectOperationalExceptions(areas:ReviewEvidence|undefined):OperationalException[];
export function exceptionReference(code:string,day:string):string;
export function exceptionRuleForReference(reference:string):ExceptionRule|undefined;
export function exceptionCsv(day:string,asOf:string,exceptions:OperationalException[],areas:ReviewEvidence):string;
