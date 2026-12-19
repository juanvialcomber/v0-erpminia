export type ExtractionDoc={source_file:string;period_start:string|null;period_end:string|null};
export type ExtractionMetric={record_type:string;source_sheet:string|null;source_row:number|null;normalized_values:unknown};
export type PlantShift={plant_shift_id:string;operation_date:string;shift_code:string;mineral_dry_metric_tons:number|string|null;source_file:string|null};
export type ShiftCoverageState='missing'|'duplicate'|'invalid_dry_tons'|'verified';
export type ShiftCoverageGap={day:string;a:ShiftCoverageState;b:ShiftCoverageState;unexpected:number};
export type MinasPlantaPeriod={
  month:string;start:string;through:string;generatedAt:string;
  extraction:{state:string;value:number|null;unit:'TMS'|'t'|null;source:string|null;mines:Array<{mine:string;value:number|null;unit:'TMS'|'t'|null;sourceRow:number|null;sheet:string|null}>};
  plant:{state:string;value:number|null;observedSubtotal:number|null;coveredDays:number;expectedDays:number;gaps:string[];gapDetails?:ShiftCoverageGap[];excludedTrials:number;unit:'TMS'};
  difference:number|null;reason:'extraction_unverified'|'unit_unverified'|'plant_incomplete'|null;
};
export const MINAS_PLANTA_PATH:string;
export const MINAS_PLANTA_API:string;
export const EXTRACTION_METRICS:readonly string[];
export function minasPlantaBounds(month:unknown,today:string):{start:string;end:string}|null;
export function buildMinasPlantaPeriod(input:{month:string;start:string;through:string;extractionDoc:ExtractionDoc|null;extractionState:string;
 records:ExtractionMetric[];plantRows:PlantShift[];plantAvailable:boolean;generatedAt:string}):MinasPlantaPeriod|null;
