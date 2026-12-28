export const REPORTED_STOCK_API:'/api/produccion/source-cutoff';
export type ReportedStockSnapshot={cutoff:string;source:string;age:number;plant:number|null;total:number|null};
export function reportedStockSnapshot(payload:unknown):ReportedStockSnapshot|null;
