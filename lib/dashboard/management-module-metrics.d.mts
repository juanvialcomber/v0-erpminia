export type ManagementModuleMetric = {total:number;label:string;detail:Array<{label:string;count:number}>;checked:number};
export type ManagementMetricKey = 'finance'|'procurement';
export const managementMetricUrls: Readonly<Record<ManagementMetricKey,string>>;
export function readManagementMetric(key:ManagementMetricKey,payload:unknown,now:number):ManagementModuleMetric|null;
