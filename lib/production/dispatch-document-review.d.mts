export type DispatchReviewRow = { date:string; lot:string; sourceRow:number; originWetKg:number; destinationWetKg:number; differenceKg:number };
export type DispatchReview = { sourceFile:string; sourceSheet:string; receiver:string; rows:DispatchReviewRow[] };
export function parseDispatchReview(text:string): DispatchReview;
