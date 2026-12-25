import type {Parsed} from './historical-transfer-review.mjs';
export function parseHistoricalTransferXlsx(bytes:Uint8Array,filename:string):Parsed&{formatProfile:{version:string;sheets:unknown[];sheetLimitExceeded:boolean}};
