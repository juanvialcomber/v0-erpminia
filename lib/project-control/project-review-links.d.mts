export function sharedProjectId(value:unknown):string|null;
export function sharedProjectHref(area:string,value:unknown):string|null;
export function projectEvidenceHref(kind:string,value:unknown):string|null;
export function visibleProjectRows<T extends {id:string}>(rows:T[],value:unknown):T[];
