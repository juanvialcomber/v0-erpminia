type Amount = string|null;
export type StockTraceRow = {date:string;opening:Amount;receipts:Amount;consumption:Amount;closing:Amount;status:string|null;documentId:string|null;hash:string|null;sheet:string|null;row:number|null;cells:string|null};
export type StockTraceTransport = {date:string;state:string|null;amount:Amount;cutoff:string|null;manualRows:number|string|null};
export type StockTraceDocument = {id:string;hash:string;file:string};
export type PlantStockTrace = {
  stock:{complete:boolean;days:number;opening:Amount;closing:Amount;receipts:Amount;consumption:Amount;continuity:Amount;residual:Amount};
  comparison:{days:number;totalDays:number;moved:Amount;received:Amount;nominalDelta:Amount;discrepantDays:number};
  daily:Array<{date:string;status:'duplicate_stock'|'missing_stock'|'unverified_stock'|'transport_overlap'|'missing_transport'|'paired';opening:Amount;received:Amount;treatedAsConsumption:Amount;closing:Amount;transported:Amount;stockResidual:Amount;source:{file:string;sheet:string;row:number;cells:string|null}|null;nominalDelta:Amount;transportSource:'historical'|'manual'|null}>;
};
export function stockTraceDates(start:unknown,end:unknown):string[]|null;
export function buildPlantStockTrace(dates:string[],stockRows:StockTraceRow[],transportRows:StockTraceTransport[],documents:StockTraceDocument[]):PlantStockTrace;
