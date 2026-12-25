export type WarehouseMovement={movementId:string|null;code:string|null;date:string|null;type:string|null;description:string|null;quantity:number|null;reportedProductBalance:number|null;syncedAt:string|null};
export type CountEvidence={quantity:number;date:string;decision:string|null};
export function projectKardexRows(rows:Record<string,unknown>[],warehouseFilter:string):WarehouseMovement[];
export function latestCount(rows:Record<string,unknown>[],dateKey:string):CountEvidence|null;
