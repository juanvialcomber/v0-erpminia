import type {ManagementPerformance} from './gantt-management-performance.mjs';
import type {ExecutiveRisk} from './gantt-executive-risk.mjs';
export function managementSnapshotCsv(data:Pick<ManagementPerformance,'day'|'weeks'|'verificationAvailable'|'documentCoverage'>&{executiveRisk?:ExecutiveRisk|null}):string|null;
