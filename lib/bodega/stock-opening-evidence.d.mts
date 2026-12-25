export type StockOpeningCounts={total:number;withoutWarehouse:number;withoutBin:number;withoutCountDate:number;unassignedZero:number;unassignedPositive:number};
export type StockOpeningEvidence=StockOpeningCounts&{positiveRows:Array<{id:string;sku:string|null;name:string|null;quantity:number;updatedAt:string|null}>;positiveRowsTruncated:boolean;readOnly:true};
export function stockOpeningEvidence(counts:StockOpeningCounts,positiveRows:Array<{id:string;part_code:string|null;part_name:string|null;quantity_on_hand:number|string|null;updated_at:string|null}>,pageSize:number):StockOpeningEvidence;
