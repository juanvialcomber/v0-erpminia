type Line={description:string|null;quantity:string|null;unit:string|null};
export const LAUDUS_LINE_PREVIEW_LIMIT:number;
export function sourceInvoiceLinePreview(rows: {description:unknown;quantity:unknown;unit:unknown}[], total:number):{
 total:number;truncated:boolean;rows:Line[];
};
export function formatLaudusLineQuantity(quantity:string|null,unit:string|null):string;
