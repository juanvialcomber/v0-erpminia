export const REPORTED_STOCK_API:'/api/produccion/source-cutoff';
export type ReportedStockSnapshot={cutoff:string;source:string;age:number;plant:number|null;total:number|null;monthFlow?:{start:string;through:string;opening:number;transport:number;consumption:number;adjustments:number;residual:number;balancedDays:number;expectedDays:number}};
export function reportedStockSnapshot(payload:unknown):ReportedStockSnapshot|null;
