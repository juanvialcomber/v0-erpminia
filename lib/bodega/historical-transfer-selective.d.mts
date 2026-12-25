export const SELECTIVE_VERSION:string;
export const SELECTIVE_MAX:number;
export function decodeSelectiveGroups(chunks:unknown,manifest:unknown):Array<{canonicalProductId:string|null;observations:Array<Record<string,unknown>>;observationCount:number;status:string;approvedQuantity:null}>;
export function runTransferV2Selective(db:unknown,start:number):Promise<{processed:number;failed:number;error:string|null}>;
