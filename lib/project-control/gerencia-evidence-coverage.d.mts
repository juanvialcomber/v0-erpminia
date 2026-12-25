export type GerenciaCoverageState='documented'|'reference'|'review'|'missing';
export type GerenciaCoverageEntry={key:GerenciaCoverageState;label:string;action:string;count:number};
export type GerenciaCoverage={source:'motil_project_evidence_coverage';cut:string;generatedAt:string;total:number;counts:Record<GerenciaCoverageState,number>;entries:GerenciaCoverageEntry[]};
export const GERENCIA_PROJECT_COVERAGE_URL:string;
export const GERENCIA_PROJECT_STATES:ReadonlyArray<Omit<GerenciaCoverageEntry,'count'>>;
export function readGerenciaProjectCoverage(data:unknown,now:number):GerenciaCoverage|null;
