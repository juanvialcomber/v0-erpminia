export type DispatchReviewRow = { date:string; lot:string; sourceRow:number; originWetKg:number; destinationWetKg:number; differenceKg:number };
export type DispatchReview = { sourceFile:string; sourceSheet:string; receiver:string; rows:DispatchReviewRow[] };
export function parseDispatchReview(text:string): DispatchReview;

export function summarizeDispatchReview(review:DispatchReview): {sourceFile:string;sourceSheet:string;firstDay:string;lastDay:string;lotRows:number};
