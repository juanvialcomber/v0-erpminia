export type LegacyMaterial = {id:string;sku:string|null;name:string|null;quantity:number|string|null;snapshot_date:string|null};
export type MaterialLink = {canonical_product_id:string|null;product_external_id:string|null;product_reconciliation_status:string|null;inventory_eligibility:string|null;unit_of_measure:string|null;laudus_stock:number|string|null;stock_position_count:number|string|null;source_date_to:string|null};
export type MaterialPosition = {product_external_id:string;warehouse_external_id:string;lot:string|null;stock:number|string|null;source_date_to:string|null};
export type MaterialWarehouse = {id:string;code:string;name:string|null;status:string|null};
export type PhysicalObservation = {canonical_product_id:string;warehouse_id:string;counted_quantity:number|string|null;counted_at:string;decision:string|null};
export type LocationAuthority={authority_state:string|null;latest_laudus_stock_date:string|null};
export type LocationRow={
 id:string;sku:string|null;name:string|null;legacyQuantity:number|null;legacySnapshot:string|null;sourceQuantity:number|null;sourceCutoff:string|null;unit:string|null;status:string;
 warehouses:Array<{code:string;quantity:number;name:string|null;warehouseId:string|null}>;
 physicalCount:null|{quantity:number;countedAt:string;decision:string};centralCountAvailable:boolean;
};
export function classifyLocationEvidence(legacyRows:LegacyMaterial[],links:MaterialLink[],positions:MaterialPosition[],warehouses:MaterialWarehouse[],counts:PhysicalObservation[],authority:LocationAuthority|null):LocationRow[];
export function scopedStockReference(warehouseCode:unknown,motilQuantity:unknown,laudusTotal:unknown,laudusIsPrimary:boolean,localReference?:{quantity:number;hasNegativePosition:boolean}|null):{
 effective_quantity:number|null;effective_source:'motil'|'laudus';stock_reference_scope:'warehouse'|'consolidated'|'unassigned';stock_blocked:boolean;reported_reference_quantity:number|null;
};
export type WarehouseRegistryRow={code:string;laudusName:string|null;motilName:string|null;state:string};
export type NegativeProduct={external_id:string;canonical_product_id:string|null;sku:string|null;description:string|null;unit_of_measure:string|null;inventory_eligibility:string|null;reconciliation_status:string|null};
export type NegativeMovement={product_external_id:string;movement_date:string|null;description:string|null;quantity:number|string|null;resulting_stock:number|string|null;synced_at:string|null};
export type NegativeEvidenceRow={productExternalId:string;productId:string|null;sku:string|null;name:string|null;unit:string|null;warehouseCode:string;warehouseName:string|null;reportedStock:number;sourceCutoff:string|null;lot:string|null;eligibility:string;identity:string;availabilityBlocked:true;warehouseBalances:Array<{code:string;stock:number}>;consolidatedStock:number|null;latestMovement:null|{date:string|null;description:string|null;quantity:number|null;resultingStock:number|null;syncedAt:string|null}};
export function warehouseRegistry(sourceWarehouses:Array<{external_id:string;name:string|null}>,motilWarehouses:MaterialWarehouse[]):WarehouseRegistryRow[];
export function negativeStockEvidence(positions:MaterialPosition[],products:NegativeProduct[],kardex:NegativeMovement[],registry:WarehouseRegistryRow[],allPositions?:MaterialPosition[]):NegativeEvidenceRow[];

export function warehouseScopedLaudusReference(link:{product_external_id:string;stock_position_count:number|string|null;laudus_stock:number|string|null}|null,positions:MaterialPosition[],warehouseCode:string|null,authority:LocationAuthority|null):{quantity:number;hasNegativePosition:boolean}|null;
