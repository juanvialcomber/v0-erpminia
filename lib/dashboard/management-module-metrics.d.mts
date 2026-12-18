export type ManagementModuleMetric = {
  total:number;label:string;context:string;detail:Array<{label:string;count:number;tone:'attention'|'neutral'|'progress';href?:string}>;checked:number;
};
export type ManagementMetricKey = 'finance'|'procurement'|'warehouse'|'maintenance'|'legal';
export const managementMetricUrls: Readonly<Record<ManagementMetricKey,string>>;
export const dashboardDestinations: Readonly<Partial<Record<ManagementMetricKey,string>>>;
export function readManagementMetric(key:ManagementMetricKey,payload:unknown,now:number):ManagementModuleMetric|null;
