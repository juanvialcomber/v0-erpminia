export type ProcessAssayEvidence={head:number;concentrate:number;tailings:number;recoveryReported:number;recoveryDerived:number};
type Row={plant_shift_id:string|null;metallurgy_state:string|null;head_grade:unknown;concentrate_grade:unknown;tailings_grade:unknown;recovery_reported:unknown;recovery_by_grades_pct:unknown};
type Range={min:number;max:number;avg:number};
export function summarizeProcessAssays<T extends Row>(rows:T[]|null,exactCount:number|null):null|{
  totalShifts:number;assayed:number;pending:number;pendingRows:T[];coveragePct:number|null;
  headGrade:Range|null;concentrateGrade:Range|null;tailingsGrade:Range|null;recovery:Range|null;
  fieldEvidence:ProcessAssayEvidence;
};
