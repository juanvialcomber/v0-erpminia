export type HseReviewCheck={label:string;present:boolean;missing:string};
export function actionableHseDate(value:unknown):string|null;
export function hseReviewChecklist(kind:'incident'|'inspection'|'risk',record:Record<string,unknown>):HseReviewCheck[];
