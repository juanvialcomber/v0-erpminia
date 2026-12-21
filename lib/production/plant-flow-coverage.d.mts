type Shift = {operation_date:string;plant_shift_id:string|null;plant_validation_status?:string|null;treated_metric_tons:number|string|null};
type Flow = {operation_date:string;movement_source_cutoff:string|null;movement_source_state:string|null;transported_t:number|string|null;movement_rows:number|string|null;manual_movement_rows:number|string|null};
export type PlantFlowDay={date:string;hasPlant:boolean;treated:number|null;transported:number|null;status:'no_plant_record'|'overlapping_transport'|'plant_unverified'|'transport_missing'|'comparable';delta:number|null;movements:number|null;manual:boolean};
export function buildPlantFlowCoverage(shifts:Shift[], flows:Flow[], start:string, through:string): {
 daily:PlantFlowDay[]; matchedDays:number; plantDays:number; daysWithDifference:number; transportOnlyDays:number;
 state:'no_overlap'|'complete_source_window'|'partial_source_window'; transported:number|null; treated:number|null; delta:number|null; cutoff:string|null; movements:number|null; manualDays:number;
};
export function matchingPlantPlan(plan:{status:string|null;period_start:string|null;period_end:string|null}|null, periodStart:string, through:string):boolean;
