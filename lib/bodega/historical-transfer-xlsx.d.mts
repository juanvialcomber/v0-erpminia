import type {Parsed} from './historical-transfer-review.mjs';
export function parseHistoricalTransferXlsx(bytes:Uint8Array,filename:string):Parsed&{formatProfile:{version:string;sheets:unknown[];sheetLimitExceeded:boolean}};

export function readHistoricalTransferSheets(bytes:Uint8Array):{sheets:{name:string;matrix:unknown[][];usedRows:number;usedColumns:number;truncated:boolean;hidden:boolean;hiddenRows:number[];hiddenColumns:number[]}[];sheetCount:number};
