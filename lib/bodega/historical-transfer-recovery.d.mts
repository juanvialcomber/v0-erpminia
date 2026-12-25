export const RECOVERY_VERSION:string;
export const RECOVERY_RAW_LIMIT:number;
export function decodeRecoveryRows(chunks:unknown,manifest:unknown):Record<string,unknown>[];
export function runTransferRecovery(db:unknown,start:number,options:{processDocument:(stage:{id:string;organization_id:string;intake_item_id:string;source_sha256:string;attempts:number;status:string;lease_token:string|null;original_name:string})=>Promise<unknown>}):Promise<{processed:number;failed:number;error:string|null}>;
